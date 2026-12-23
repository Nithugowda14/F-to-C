import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { DeliverySlot } from '../models/DeliverySlot';
import { Order } from '../models/Order';
import { User } from '../models/User';
import { authenticate, requirePermission } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit.service';
import { notifyUser } from '../services/notification.service';
import { Errors } from '../utils/errors';

export const deliveryRouter = Router();

deliveryRouter.use(authenticate);

// ==========================================
// Module 11: Delivery Slots & Dispatch Ops
// ==========================================

deliveryRouter.get(
  '/slots',
  requirePermission('delivery:read'),
  asyncHandler(async (_req, res) => {
    const slots = await DeliverySlot.find().sort({ sortOrder: 1, startTime: 1 }).lean();
    res.json({ success: true, data: slots });
  }),
);

deliveryRouter.post(
  '/slots',
  requirePermission('settings:manage'),
  validate({
    body: z.object({
      label: z.string().trim().min(2).max(80),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      maxOrders: z.number().int().min(1).default(100),
      cutoffMinutesBefore: z.number().int().min(0).default(60),
      deliveryFeeOverride: z.number().min(0).optional(),
      activeDays: z.array(z.number().int().min(0).max(6)).default([0, 1, 2, 3, 4, 5, 6]),
      isActive: z.boolean().default(true),
      sortOrder: z.number().int().default(0),
    }),
  }),
  asyncHandler(async (req, res) => {
    const slot = await DeliverySlot.create(req.body);
    await recordAudit({ req, action: 'delivery_slot.created', resource: 'delivery_slot', resourceId: String(slot._id) });
    res.status(201).json({ success: true, data: slot });
  }),
);

deliveryRouter.patch(
  '/slots/:id',
  requirePermission('settings:manage'),
  asyncHandler(async (req, res) => {
    const slot = await DeliverySlot.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
    if (!slot) throw Errors.notFound('Delivery slot not found');
    res.json({ success: true, data: slot });
  }),
);

deliveryRouter.get(
  '/riders',
  requirePermission('delivery:read'),
  asyncHandler(async (_req, res) => {
    const riders = await User.find({ role: 'rider', isDeleted: false }).select('-fcmTokens').sort({ name: 1 }).lean();
    res.json({ success: true, data: riders });
  }),
);

deliveryRouter.get(
  '/dispatch-board',
  requirePermission('delivery:read'),
  asyncHandler(async (_req, res) => {
    const orders = await Order.find({
      status: { $in: ['ready_for_delivery', 'assigned', 'out_for_delivery', 'failed_delivery'] },
    })
      .sort({ 'deliverySlot.date': 1, 'deliverySlot.startTime': 1 })
      .limit(200)
      .lean();
    res.json({ success: true, data: orders });
  }),
);

deliveryRouter.get(
  '/history',
  requirePermission('delivery:read'),
  asyncHandler(async (_req, res) => {
    const history = await Order.find({
      status: { $in: ['delivered', 'failed_delivery'] },
    })
      .sort({ updatedAt: -1 })
      .limit(150)
      .lean();
    res.json({ success: true, data: history });
  }),
);

deliveryRouter.post(
  '/orders/:orderId/assign-rider',
  requirePermission('delivery:write'),
  validate({ body: z.object({ riderId: z.string().regex(/^[0-9a-fA-F]{24}$/) }) }),
  asyncHandler(async (req, res) => {
    const [order, rider] = await Promise.all([
      Order.findById(req.params.orderId),
      User.findOne({ _id: req.body.riderId, role: 'rider', isActive: true, isDeleted: false }),
    ]);
    if (!order) throw Errors.notFound('Order not found');
    if (!rider) throw Errors.notFound('Active rider not found');
    if (!['ready_for_delivery', 'assigned', 'failed_delivery'].includes(order.status)) {
      throw Errors.badRequest(`Order cannot be assigned from status '${order.status}'`);
    }

    order.delivery.riderId = rider._id as mongoose.Types.ObjectId;
    order.delivery.riderName = rider.name;
    order.delivery.riderPhone = rider.phone;
    order.delivery.assignedAt = new Date();
    order.status = 'assigned';
    order.statusHistory.push({
      status: 'assigned',
      note: `Assigned to rider ${rider.name}`,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();

    await User.findByIdAndUpdate(rider._id, {
      $inc: { 'riderMeta.activeOrdersCount': 1 },
      $set: { 'riderMeta.availability': 'busy' },
    });
    await recordAudit({ req, action: 'delivery.rider_assigned', resource: 'order', resourceId: String(order._id), metadata: { riderId: req.body.riderId } });
    res.json({ success: true, data: order });
  }),
);

// ==========================================
// Rider Self-Service Endpoints (used by mobile-responsive /rider view)
// ==========================================

deliveryRouter.get(
  '/rider/orders',
  requirePermission('rider:operate'),
  asyncHandler(async (req, res) => {
    const isAdmin = req.auth!.role !== 'rider';
    const filter: Record<string, unknown> = {
      status: { $in: ['assigned', 'accepted', 'picked_up', 'out_for_delivery', 'delivered', 'failed_delivery'] },
    };
    if (!isAdmin) filter['delivery.riderId'] = req.auth!.userId;
    const orders = await Order.find(filter).sort({ 'deliverySlot.date': 1, updatedAt: -1 }).limit(100).lean();
    res.json({ success: true, data: orders });
  }),
);

deliveryRouter.post(
  '/rider/status',
  requirePermission('rider:operate'),
  validate({ body: z.object({ availability: z.enum(['online', 'offline', 'busy']) }) }),
  asyncHandler(async (req, res) => {
    const user = await User.findByIdAndUpdate(
      req.auth!.userId,
      { $set: { 'riderMeta.availability': req.body.availability } },
      { new: true },
    ).lean();
    res.json({ success: true, data: user?.riderMeta });
  }),
);

deliveryRouter.post(
  '/rider/orders/:orderId/accept',
  requirePermission('rider:operate'),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.orderId);
    if (!order) throw Errors.notFound('Order not found');
    if (req.auth!.role === 'rider' && String(order.delivery.riderId) !== req.auth!.userId) {
      throw Errors.forbidden('Order is assigned to a different rider');
    }
    order.status = 'accepted';
    order.statusHistory.push({
      status: 'accepted',
      note: `Accepted by ${order.delivery.riderName ?? 'rider'}`,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: 'Order Accepted by Rider',
      body: `${order.delivery.riderName ?? 'Your rider'} accepted order ${order.orderNumber}.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);

deliveryRouter.post(
  '/rider/orders/:orderId/picked-up',
  requirePermission('rider:operate'),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.orderId);
    if (!order) throw Errors.notFound('Order not found');
    if (req.auth!.role === 'rider' && String(order.delivery.riderId) !== req.auth!.userId) {
      throw Errors.forbidden('Order is assigned to a different rider');
    }
    order.status = 'picked_up';
    order.statusHistory.push({
      status: 'picked_up',
      note: `Picked up by ${order.delivery.riderName ?? 'rider'}`,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: 'Order Picked Up',
      body: `Order ${order.orderNumber} has been picked up from our farm hub.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);

deliveryRouter.post(
  '/rider/orders/:orderId/pickup',
  requirePermission('rider:operate'),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.orderId);
    if (!order) throw Errors.notFound('Order not found');
    if (req.auth!.role === 'rider' && String(order.delivery.riderId) !== req.auth!.userId) {
      throw Errors.forbidden('Order is assigned to a different rider');
    }
    order.status = 'out_for_delivery';
    order.delivery.outForDeliveryAt = new Date();
    order.delivery.attempts += 1;
    order.statusHistory.push({
      status: 'out_for_delivery',
      note: `Picked up by ${order.delivery.riderName ?? 'rider'}`,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: 'Out for Delivery!',
      body: `Your order ${order.orderNumber} is on the way with ${order.delivery.riderName ?? 'our rider'}.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);

deliveryRouter.post(
  '/rider/orders/:orderId/deliver',
  requirePermission('rider:operate'),
  validate({ body: z.object({ proofNote: z.string().max(300).optional(), codCollected: z.boolean().optional() }) }),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.orderId);
    if (!order) throw Errors.notFound('Order not found');
    if (req.auth!.role === 'rider' && String(order.delivery.riderId) !== req.auth!.userId) {
      throw Errors.forbidden('Order is assigned to a different rider');
    }
    order.status = 'delivered';
    order.delivery.deliveredAt = new Date();
    order.delivery.proofNote = req.body.proofNote ?? 'Delivered to customer';
    if (order.payment.method === 'cod' && req.body.codCollected !== false) {
      order.payment.status = 'paid';
      order.payment.paidAt = new Date();
    }
    order.statusHistory.push({
      status: 'delivered',
      note: order.delivery.proofNote,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    if (order.delivery.riderId) {
      await User.findByIdAndUpdate(order.delivery.riderId, {
        $inc: { 'riderMeta.activeOrdersCount': -1 },
      });
    }
    await notifyUser({
      userId: order.customerId,
      title: 'Delivered Fresh!',
      body: `Order ${order.orderNumber} has been delivered. Enjoy farm-fresh produce!`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);

deliveryRouter.post(
  '/rider/orders/:orderId/fail',
  requirePermission('rider:operate'),
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.orderId);
    if (!order) throw Errors.notFound('Order not found');
    if (req.auth!.role === 'rider' && String(order.delivery.riderId) !== req.auth!.userId) {
      throw Errors.forbidden('Order is assigned to a different rider');
    }
    order.status = 'failed_delivery';
    order.delivery.failedAt = new Date();
    order.delivery.failureReason = req.body.reason;
    order.statusHistory.push({
      status: 'failed_delivery',
      note: req.body.reason,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: 'Delivery Attempt Failed',
      body: `We could not deliver ${order.orderNumber}: ${req.body.reason}. Support will reschedule shortly.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);
