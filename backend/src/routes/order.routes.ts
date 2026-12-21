import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Cart } from '../models/Cart';
import { User } from '../models/User';
import { Order } from '../models/Order';
import { Coupon } from '../models/Coupon';
import { DeliverySlot } from '../models/DeliverySlot';
import { SupportTicket } from '../models/SupportTicket';
import { Notification } from '../models/Notification';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { runInTransaction } from '../config/database';
import { cacheDeletePrefix } from '../config/redis';
import { getBusinessSettings } from '../services/settings.service';
import { calculateOrderPricing } from '../services/pricing.service';
import { deductStockFEFO, restoreStockFromOrder } from '../services/inventory.service';
import { notifyUser } from '../services/notification.service';
import { recordAudit } from '../services/audit.service';
import { createPaymentOrder, verifyPaymentSignature, verifyWebhookSignature } from '../providers/payment.provider';
import { generateOrderNumber } from '../utils/crypto';
import { buildPaginationMeta, parsePagination } from '../utils/pagination';
import { Errors } from '../utils/errors';

export const orderRouter = Router();

// Public webhook endpoint (signature verified via HMAC on rawBody)
orderRouter.post(
  '/payments/webhook',
  asyncHandler(async (req, res) => {
    const signature = req.header('x-razorpay-signature') ?? req.header('x-webhook-signature');
    if (!req.rawBody || !verifyWebhookSignature(req.rawBody, signature)) {
      throw Errors.unauthorized('Invalid webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const event = req.body as {
      event?: string;
      payload?: { payment?: { entity?: { order_id?: string; id?: string; status?: string } } };
    };
    const paymentEntity = event.payload?.payment?.entity;
    const providerOrderId = paymentEntity?.order_id;
    const providerPaymentId = paymentEntity?.id;

    if (providerOrderId) {
      const order = await Order.findOne({ 'payment.providerOrderId': providerOrderId });
      if (order && event.event === 'payment.captured' && order.payment.status !== 'paid') {
        order.payment.status = 'paid';
        order.payment.providerPaymentId = providerPaymentId;
        order.payment.paidAt = new Date();
        if (order.status === 'pending_payment') {
          order.status = 'confirmed';
          order.statusHistory.push({ status: 'confirmed', note: 'Payment captured via webhook', at: new Date() });
        }
        await order.save();
        await notifyUser({
          userId: order.customerId,
          title: 'Payment Confirmed',
          body: `Order ${order.orderNumber} is confirmed and queued for fresh packing.`,
          type: 'order',
          data: { orderId: String(order._id), orderNumber: order.orderNumber },
        });
      }
      if (order && event.event === 'payment.failed' && order.payment.status === 'pending') {
        order.payment.status = 'failed';
        await order.save();
      }
    }

    res.json({ success: true, received: true });
  }),
);

// Authenticated customer endpoints
orderRouter.use(authenticate);

// POST /api/v1/orders/checkout
orderRouter.post(
  '/checkout',
  validate({
    body: z.object({
      addressId: z.string().min(1),
      slotId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      paymentMethod: z.enum(['online', 'cod']),
      couponCode: z.string().trim().max(40).optional(),
      idempotencyKey: z.string().trim().min(8).max(100).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const userId = req.auth!.userId;
    const { addressId, slotId, deliveryDate, paymentMethod, couponCode, idempotencyKey } = req.body as {
      addressId: string;
      slotId: string;
      deliveryDate: string;
      paymentMethod: 'online' | 'cod';
      couponCode?: string;
      idempotencyKey?: string;
    };

    // Idempotency protection prevents duplicate orders on retries/double taps
    if (idempotencyKey) {
      const existing = await Order.findOne({ idempotencyKey, customerId: userId }).lean();
      if (existing) {
        res.json({ success: true, data: { order: existing, idempotentReplay: true } });
        return;
      }
    }

    const [settings, user, cart, slot] = await Promise.all([
      getBusinessSettings(),
      User.findById(userId).lean(),
      Cart.findOne({ userId }).lean(),
      DeliverySlot.findOne({ _id: slotId, isActive: true }).lean(),
    ]);

    if (!user) throw Errors.notFound('Customer account not found');
    if (!cart || cart.items.length === 0) throw Errors.badRequest('Your cart is empty');
    if (!slot) throw Errors.badRequest('Selected delivery slot is unavailable');

    const address = user.addresses.find((a) => String(a._id) === addressId);
    if (!address) throw Errors.badRequest('Selected delivery address not found');

    if (settings.serviceablePincodes.length > 0 && !settings.serviceablePincodes.includes(address.pincode)) {
      throw Errors.badRequest(`Sorry, we do not deliver to pincode ${address.pincode} yet.`, undefined, 'PINCODE_UNSERVICEABLE');
    }

    // Check slot capacity
    const bookedCount = await Order.countDocuments({
      'deliverySlot.slotId': slot._id,
      'deliverySlot.date': deliveryDate,
      status: { $nin: ['cancelled', 'refunded'] },
    });
    if (bookedCount >= slot.maxOrders) {
      throw Errors.conflict('Selected delivery slot is full. Please choose another slot.', 'SLOT_FULL');
    }

    const effectiveCoupon = couponCode ?? cart.couponCode;
    const summary = await calculateOrderPricing({
      userId,
      items: cart.items,
      couponCode: effectiveCoupon,
      deliveryFeeOverride: slot.deliveryFeeOverride,
      strictStock: true,
    });

    if (summary.pricing.subtotal < settings.minOrderAmount) {
      throw Errors.badRequest(`Minimum order value is ₹${settings.minOrderAmount}`, undefined, 'MIN_ORDER_NOT_MET');
    }
    if (paymentMethod === 'cod') {
      if (!settings.codEnabled) throw Errors.badRequest('Cash on delivery is currently disabled', undefined, 'COD_DISABLED');
      if (summary.pricing.grandTotal > settings.codMaxOrderAmount) {
        throw Errors.badRequest(`COD is available only up to ₹${settings.codMaxOrderAmount}`, undefined, 'COD_LIMIT_EXCEEDED');
      }
    } else if (!settings.onlinePaymentEnabled) {
      throw Errors.badRequest('Online payment is currently unavailable', undefined, 'ONLINE_PAYMENT_DISABLED');
    }

    const orderNumber = generateOrderNumber('FF');
    const invoiceNumber = generateOrderNumber('INV');
    const orderId = new mongoose.Types.ObjectId();

    const createdOrder = await runInTransaction(async (session) => {
      const orderItems = [];
      for (const line of summary.items) {
        const allocations = await deductStockFEFO({
          productId: line.productId,
          productName: line.name,
          quantity: line.quantity,
          orderId,
          actorId: userId,
          session,
        });
        orderItems.push({
          productId: line.productId,
          sku: line.sku,
          name: line.name,
          unit: line.unit,
          imageUrl: line.imageUrl,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          taxPercent: line.taxPercent,
          taxAmount: line.taxAmount,
          lineSubtotal: line.lineSubtotal,
          batchAllocations: allocations,
        });
      }

      if (summary.pricing.couponCode) {
        const couponUpdate = await Coupon.findOneAndUpdate(
          { code: summary.pricing.couponCode, $expr: { $lt: ['$usedCount', '$usageLimit'] } },
          { $inc: { usedCount: 1 } },
          { new: true, session: session ?? undefined },
        );
        if (!couponUpdate) {
          throw Errors.conflict('Coupon usage limit reached', 'COUPON_EXHAUSTED');
        }
      }

      let paymentOrderInfo: {
        provider: 'mock' | 'razorpay' | 'cashfree' | 'cod';
        providerOrderId?: string;
        clientKeyId?: string;
        amountPaise?: number;
      } = { provider: 'cod' };

      if (paymentMethod === 'online') {
        paymentOrderInfo = await createPaymentOrder({
          orderNumber,
          amountInr: summary.pricing.grandTotal,
          customerPhone: user.phone,
          customerEmail: user.email,
        });
      }

      const initialStatus = paymentMethod === 'cod' ? 'confirmed' : 'pending_payment';
      const [doc] = await Order.create(
        [
          {
            _id: orderId,
            orderNumber,
            invoiceNumber,
            customerId: userId,
            idempotencyKey,
            items: orderItems,
            pricing: {
              subtotal: summary.pricing.subtotal,
              discount: summary.pricing.discount,
              couponCode: summary.pricing.couponCode,
              deliveryFee: summary.pricing.deliveryFee,
              taxTotal: summary.pricing.taxTotal,
              grandTotal: summary.pricing.grandTotal,
            },
            deliveryAddress: {
              label: address.label,
              recipientName: address.recipientName,
              phone: address.phone,
              line1: address.line1,
              line2: address.line2,
              landmark: address.landmark,
              city: address.city,
              state: address.state,
              pincode: address.pincode,
              location: address.location,
            },
            deliverySlot: {
              slotId: slot._id,
              label: slot.label,
              date: deliveryDate,
              startTime: slot.startTime,
              endTime: slot.endTime,
            },
            payment: {
              method: paymentMethod,
              status: 'pending',
              provider: paymentOrderInfo.provider,
              providerOrderId: paymentOrderInfo.providerOrderId,
            },
            status: initialStatus,
            statusHistory: [
              {
                status: initialStatus,
                note: paymentMethod === 'cod' ? 'Order confirmed (Cash on Delivery)' : 'Awaiting online payment confirmation',
                actorId: userId,
                at: new Date(),
              },
            ],
          },
        ],
        { session: session ?? undefined },
      );

      await Cart.findOneAndUpdate(
        { userId },
        { $set: { items: [], couponCode: undefined } },
        { session: session ?? undefined },
      );

      return { order: doc, paymentGateway: paymentMethod === 'online' ? paymentOrderInfo : null };
    });

    await cacheDeletePrefix('catalog:products:');
    await notifyUser({
      userId,
      title: paymentMethod === 'cod' ? 'Order Placed!' : 'Complete Payment',
      body:
        paymentMethod === 'cod'
          ? `Order ${orderNumber} (₹${summary.pricing.grandTotal}) is confirmed for ${deliveryDate} (${slot.label}).`
          : `Order ${orderNumber} created. Complete payment of ₹${summary.pricing.grandTotal} to confirm.`,
      type: 'order',
      data: { orderId: String(orderId), orderNumber },
    });
    await recordAudit({
      req,
      action: 'order.created',
      resource: 'order',
      resourceId: String(orderId),
      metadata: { orderNumber, total: summary.pricing.grandTotal, paymentMethod },
    });

    res.status(201).json({ success: true, data: createdOrder });
  }),
);

// POST /api/v1/orders/:id/verify-payment
orderRouter.post(
  '/:id/verify-payment',
  validate({
    body: z.object({
      providerOrderId: z.string().min(4),
      providerPaymentId: z.string().min(4),
      signature: z.string().min(4),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customerId: req.auth!.userId });
    if (!order) throw Errors.notFound('Order not found');
    if (order.payment.method !== 'online') throw Errors.badRequest('Not an online payment order');
    if (order.payment.status === 'paid') {
      res.json({ success: true, data: order });
      return;
    }

    const { providerOrderId, providerPaymentId, signature } = req.body as {
      providerOrderId: string;
      providerPaymentId: string;
      signature: string;
    };

    if (order.payment.providerOrderId !== providerOrderId) {
      throw Errors.badRequest('Payment order ID mismatch');
    }

    const valid = verifyPaymentSignature({
      provider: order.payment.provider as 'mock' | 'razorpay' | 'cashfree',
      providerOrderId,
      providerPaymentId,
      signature,
    });

    if (!valid) {
      throw Errors.badRequest('Invalid payment signature', undefined, 'INVALID_PAYMENT_SIGNATURE');
    }

    order.payment.status = 'paid';
    order.payment.providerPaymentId = providerPaymentId;
    order.payment.paidAt = new Date();
    if (order.status === 'pending_payment') {
      order.status = 'confirmed';
      order.statusHistory.push({
        status: 'confirmed',
        note: 'Online payment verified',
        actorId: new mongoose.Types.ObjectId(req.auth!.userId),
        at: new Date(),
      });
    }
    await order.save();

    await notifyUser({
      userId: req.auth!.userId,
      title: 'Payment Successful',
      body: `We received ₹${order.pricing.grandTotal} for order ${order.orderNumber}.`,
      type: 'order',
      data: { orderId: String(order._id), orderNumber: order.orderNumber },
    });

    res.json({ success: true, data: order });
  }),
);

// GET /api/v1/orders (customer order history)
orderRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 15, 50);
    const [items, total] = await Promise.all([
      Order.find({ customerId: req.auth!.userId }).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments({ customerId: req.auth!.userId }),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

// GET /api/v1/orders/notifications/me
orderRouter.get(
  '/notifications/me',
  asyncHandler(async (req, res) => {
    const items = await Notification.find({ userId: req.auth!.userId }).sort({ createdAt: -1 }).limit(50).lean();
    res.json({ success: true, data: items });
  }),
);

// PATCH /api/v1/orders/notifications/:id/read
orderRouter.patch(
  '/notifications/:id/read',
  asyncHandler(async (req, res) => {
    await Notification.findOneAndUpdate(
      { _id: req.params.id, userId: req.auth!.userId },
      { $set: { isRead: true, readAt: new Date() } },
    );
    res.json({ success: true, data: { read: true } });
  }),
);

// POST /api/v1/orders/support/tickets
orderRouter.post(
  '/support/tickets',
  validate({
    body: z.object({
      orderId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
      category: z.enum(['delivery', 'quality', 'payment', 'missing_item', 'account', 'other']),
      subject: z.string().trim().min(4).max(160),
      message: z.string().trim().min(5).max(1500),
    }),
  }),
  asyncHandler(async (req, res) => {
    const ticket = await SupportTicket.create({
      ticketNumber: generateOrderNumber('TKT'),
      customerId: req.auth!.userId,
      orderId: req.body.orderId,
      category: req.body.category,
      subject: req.body.subject,
      messages: [
        {
          senderId: req.auth!.userId,
          senderRole: 'customer',
          body: req.body.message,
          at: new Date(),
        },
      ],
    });
    res.status(201).json({ success: true, data: ticket });
  }),
);

// GET /api/v1/orders/support/tickets
orderRouter.get(
  '/support/tickets',
  asyncHandler(async (req, res) => {
    const tickets = await SupportTicket.find({ customerId: req.auth!.userId }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: tickets });
  }),
);

// GET /api/v1/orders/:id
orderRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customerId: req.auth!.userId }).lean();
    if (!order) throw Errors.notFound('Order not found');
    res.json({ success: true, data: order });
  }),
);

// GET /api/v1/orders/:id/invoice
orderRouter.get(
  '/:id/invoice',
  asyncHandler(async (req, res) => {
    const [order, settings] = await Promise.all([
      Order.findOne({ _id: req.params.id, customerId: req.auth!.userId }).lean(),
      getBusinessSettings(),
    ]);
    if (!order) throw Errors.notFound('Order not found');
    res.json({
      success: true,
      data: {
        invoiceNumber: order.invoiceNumber,
        orderNumber: order.orderNumber,
        issuedAt: order.createdAt,
        seller: {
          name: settings.businessName,
          email: settings.supportEmail,
          phone: settings.supportPhone,
          gstNumber: settings.gstNumber,
        },
        buyer: order.deliveryAddress,
        items: order.items,
        pricing: order.pricing,
        payment: order.payment,
      },
    });
  }),
);

// POST /api/v1/orders/:id/reorder
orderRouter.post(
  '/:id/reorder',
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, customerId: req.auth!.userId }).lean();
    if (!order) throw Errors.notFound('Order not found');
    const items = order.items.map((i) => ({ productId: i.productId, quantity: i.quantity }));
    await Cart.findOneAndUpdate(
      { userId: req.auth!.userId },
      { $set: { items } },
      { upsert: true },
    );
    res.json({ success: true, data: { reorderedCount: items.length } });
  }),
);

// POST /api/v1/orders/:id/cancel
orderRouter.post(
  '/:id/cancel',
  validate({ body: z.object({ reason: z.string().trim().min(3).max(300) }) }),
  asyncHandler(async (req, res) => {
    const settings = await getBusinessSettings();
    const order = await Order.findOne({ _id: req.params.id, customerId: req.auth!.userId });
    if (!order) throw Errors.notFound('Order not found');

    if (!['pending_payment', 'confirmed'].includes(order.status)) {
      throw Errors.badRequest('Order is already being prepared and cannot be self-cancelled. Please contact support.');
    }

    const minutesElapsed = (Date.now() - order.createdAt.getTime()) / 60000;
    if (order.status === 'confirmed' && minutesElapsed > settings.cancellationWindowMinutes) {
      throw Errors.badRequest(`Cancellation window (${settings.cancellationWindowMinutes} min) has passed.`);
    }

    await runInTransaction(async (session) => {
      await restoreStockFromOrder({
        items: order.items,
        orderId: order._id as mongoose.Types.ObjectId,
        actorId: req.auth!.userId,
        reason: `Customer cancelled order ${order.orderNumber}`,
        session,
      });
      order.status = 'cancelled';
      order.cancellationReason = req.body.reason;
      order.cancelledAt = new Date();
      if (order.payment.status === 'paid') {
        order.payment.status = 'refund_pending';
      }
      order.statusHistory.push({
        status: 'cancelled',
        note: req.body.reason,
        actorId: new mongoose.Types.ObjectId(req.auth!.userId),
        at: new Date(),
      });
      await order.save({ session: session ?? undefined });
    });

    await cacheDeletePrefix('catalog:products:');
    await recordAudit({
      req,
      action: 'order.customer_cancelled',
      resource: 'order',
      resourceId: String(order._id),
      metadata: { reason: req.body.reason },
    });

    res.json({ success: true, data: order });
  }),
);
