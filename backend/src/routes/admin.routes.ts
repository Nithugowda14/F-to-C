import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User } from '../models/User';
import { Order, ORDER_STATUSES } from '../models/Order';
import { Product } from '../models/Product';
import { Farmer } from '../models/Farmer';
import { Procurement } from '../models/Procurement';
import { InventoryBatch } from '../models/InventoryBatch';
import { StockAdjustment } from '../models/StockAdjustment';
import { SupportTicket } from '../models/SupportTicket';
import { Coupon } from '../models/Coupon';
import { Banner } from '../models/Banner';
import { BusinessSetting } from '../models/BusinessSetting';
import { AuditLog } from '../models/AuditLog';
import { ROLES } from '../types/auth';
import { authenticate, requirePermission } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { runInTransaction } from '../config/database';
import { cacheDeletePrefix } from '../config/redis';
import { getBusinessSettings, invalidateSettingsCache } from '../services/settings.service';
import { restoreStockFromOrder } from '../services/inventory.service';
import { notifyUser } from '../services/notification.service';
import { recordAudit } from '../services/audit.service';
import { initiateRefund } from '../providers/payment.provider';
import { toCsv } from '../utils/csv';
import { buildPaginationMeta, parsePagination } from '../utils/pagination';
import { computeBusinessIntelligence } from '../services/bi.service';
import { Errors } from '../utils/errors';

export const adminRouter = Router();

adminRouter.use(authenticate);

// ==========================================
// Module 12: Admin Dashboard & Alerts
// ==========================================

adminRouter.get(
  '/dashboard',
  requirePermission('dashboard:read'),
  asyncHandler(async (_req, res) => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const [
      orderStatsAgg,
      todayOrdersAgg,
      revenueTrend,
      totalCustomers,
      totalFarmers,
      activeProducts,
      lowStockProducts,
      expiringBatches,
      procurementAgg,
      openTickets,
      wastageAgg,
    ] = await Promise.all([
      Order.aggregate([
        { $group: { _id: '$status', count: { $sum: 1 }, revenue: { $sum: '$pricing.grandTotal' } } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: startOfToday }, status: { $nin: ['cancelled', 'refunded'] } } },
        { $group: { _id: null, count: { $sum: 1 }, revenue: { $sum: '$pricing.grandTotal' } } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: thirtyDaysAgo }, status: { $nin: ['cancelled', 'refunded'] } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            orders: { $sum: 1 },
            revenue: { $sum: '$pricing.grandTotal' },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      User.countDocuments({ role: 'customer', isDeleted: false }),
      Farmer.countDocuments({ status: 'active' }),
      Product.countDocuments({ isActive: true }),
      Product.find({ isActive: true, $expr: { $lte: ['$availableStock', '$lowStockThreshold'] } })
        .select('name sku availableStock lowStockThreshold unit')
        .limit(20)
        .lean(),
      InventoryBatch.find({
        status: 'active',
        expiresAt: { $lte: new Date(Date.now() + 48 * 3600 * 1000) },
      })
        .populate('productId', 'name sku unit')
        .sort({ expiresAt: 1 })
        .limit(20)
        .lean(),
      Procurement.aggregate([
        {
          $group: {
            _id: null,
            totalOrders: { $sum: 1 },
            totalCost: { $sum: { $cond: [{ $gt: ['$totalPayableCost', 0] }, '$totalPayableCost', '$totalEstimatedCost'] } },
            totalPaid: { $sum: '$paidAmount' },
          },
        },
      ]),
      SupportTicket.countDocuments({ status: { $in: ['open', 'in_progress'] } }),
      StockAdjustment.aggregate([
        { $match: { type: { $in: ['wastage', 'damage', 'expiry'] }, createdAt: { $gte: thirtyDaysAgo } } },
        { $group: { _id: null, totalCost: { $sum: '$costImpact' }, entries: { $sum: 1 } } },
      ]),
    ]);

    const statusBreakdown: Record<string, number> = {};
    let totalOrders = 0;
    let totalRevenue = 0;
    for (const row of orderStatsAgg) {
      statusBreakdown[row._id] = row.count;
      totalOrders += row.count;
      if (!['cancelled', 'refunded'].includes(row._id)) {
        totalRevenue += row.revenue;
      }
    }

    res.json({
      success: true,
      data: {
        sales: {
          totalOrders,
          totalRevenue: Math.round(totalRevenue * 100) / 100,
          todayOrders: todayOrdersAgg[0]?.count ?? 0,
          todayRevenue: Math.round((todayOrdersAgg[0]?.revenue ?? 0) * 100) / 100,
          statusBreakdown,
          revenueTrend,
        },
        counts: {
          totalCustomers,
          totalFarmers,
          activeProducts,
          openTickets,
          lowStockCount: lowStockProducts.length,
          expiringBatchCount: expiringBatches.length,
        },
        procurement: {
          totalOrders: procurementAgg[0]?.totalOrders ?? 0,
          totalCost: Math.round((procurementAgg[0]?.totalCost ?? 0) * 100) / 100,
          totalPaid: Math.round((procurementAgg[0]?.totalPaid ?? 0) * 100) / 100,
          pendingPayables: Math.round(((procurementAgg[0]?.totalCost ?? 0) - (procurementAgg[0]?.totalPaid ?? 0)) * 100) / 100,
        },
        wastage30d: {
          totalCost: Math.round((wastageAgg[0]?.totalCost ?? 0) * 100) / 100,
          entries: wastageAgg[0]?.entries ?? 0,
        },
        alerts: {
          lowStockProducts,
          expiringBatches,
        },
      },
    });
  }),
);

// Enterprise BI Analytics + Business Decision Engine
adminRouter.get(
  '/bi',
  requirePermission('dashboard:read'),
  asyncHandler(async (req, res) => {
    const range = typeof req.query.range === 'string' ? req.query.range : '30d';
    const from = typeof req.query.from === 'string' ? req.query.from : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to : undefined;
    const data = await computeBusinessIntelligence(range, from, to);
    res.json({ success: true, data });
  }),
);

// ==========================================
// Module 13: Customer, Order & Support Management
// ==========================================

adminRouter.get(
  '/customers',
  requirePermission('customers:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20, 100);
    const filter: Record<string, unknown> = { role: 'customer', isDeleted: false };
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const escaped = req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: escaped, $options: 'i' } },
        { phone: { $regex: escaped, $options: 'i' } },
        { email: { $regex: escaped, $options: 'i' } },
      ];
    }
    const [items, total] = await Promise.all([
      User.find(filter).select('-fcmTokens').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

adminRouter.patch(
  '/customers/:id/status',
  requirePermission('customers:write'),
  validate({ body: z.object({ isActive: z.boolean() }) }),
  asyncHandler(async (req, res) => {
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: 'customer' },
      { $set: { isActive: req.body.isActive } },
      { new: true },
    ).lean();
    if (!user) throw Errors.notFound('Customer not found');
    await recordAudit({ req, action: 'customer.status_updated', resource: 'user', resourceId: req.params.id, metadata: req.body });
    res.json({ success: true, data: user });
  }),
);

adminRouter.get(
  '/orders',
  requirePermission('orders:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 25, 100);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.paymentStatus === 'string' && req.query.paymentStatus) filter['payment.status'] = req.query.paymentStatus;
    if (typeof req.query.date === 'string' && req.query.date) filter['deliverySlot.date'] = req.query.date;
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const escaped = req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { orderNumber: { $regex: escaped, $options: 'i' } },
        { 'deliveryAddress.recipientName': { $regex: escaped, $options: 'i' } },
        { 'deliveryAddress.phone': { $regex: escaped, $options: 'i' } },
        { 'deliveryAddress.pincode': { $regex: escaped, $options: 'i' } },
      ];
    }

    const [items, total] = await Promise.all([
      Order.find(filter).populate('customerId', 'name phone email').sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

adminRouter.patch(
  '/orders/:id/status',
  requirePermission('orders:manage'),
  validate({
    body: z.object({
      status: z.enum(ORDER_STATUSES),
      note: z.string().max(300).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.id);
    if (!order) throw Errors.notFound('Order not found');
    order.status = req.body.status;
    order.statusHistory.push({
      status: req.body.status,
      note: req.body.note ?? 'Status updated by admin',
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: `Order ${req.body.status.replace(/_/g, ' ')}`,
      body: `Your order ${order.orderNumber} status is now: ${req.body.status.replace(/_/g, ' ')}.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    await recordAudit({ req, action: 'order.status_updated', resource: 'order', resourceId: String(order._id), metadata: req.body });
    res.json({ success: true, data: order });
  }),
);

adminRouter.post(
  '/orders/:id/cancel-refund',
  requirePermission('orders:refund'),
  validate({
    body: z.object({
      reason: z.string().trim().min(3).max(300),
      issueRefund: z.boolean().default(true),
      refundAmount: z.number().min(0).optional(),
      restockItems: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.id);
    if (!order) throw Errors.notFound('Order not found');

    await runInTransaction(async (session) => {
      if (req.body.restockItems && !['cancelled', 'refunded'].includes(order.status)) {
        await restoreStockFromOrder({
          items: order.items,
          orderId: order._id as mongoose.Types.ObjectId,
          actorId: req.auth!.userId,
          reason: `Admin cancelled/refunded ${order.orderNumber}: ${req.body.reason}`,
          session,
        });
      }

      if (req.body.issueRefund && ['paid', 'refund_pending'].includes(order.payment.status)) {
        const amt = req.body.refundAmount ?? order.pricing.grandTotal;
        const refund = await initiateRefund({
          provider: order.payment.provider,
          providerPaymentId: order.payment.providerPaymentId,
          amountInr: amt,
          reason: req.body.reason,
        });
        order.payment.status = 'refunded';
        order.payment.refundId = refund.refundId;
        order.payment.refundAmount = amt;
        order.payment.refundReason = req.body.reason;
        order.payment.refundedAt = new Date();
        order.status = 'refunded';
      } else {
        order.status = 'cancelled';
        order.cancelledAt = new Date();
      }
      order.cancellationReason = req.body.reason;
      order.statusHistory.push({
        status: order.status,
        note: req.body.reason,
        actorId: new mongoose.Types.ObjectId(req.auth!.userId),
        at: new Date(),
      });
      await order.save({ session: session ?? undefined });
    });

    await cacheDeletePrefix('catalog:products:');
    await recordAudit({ req, action: 'order.cancelled_refunded', resource: 'order', resourceId: String(order._id), metadata: req.body });
    res.json({ success: true, data: order });
  }),
);

adminRouter.get(
  '/support/tickets',
  requirePermission('support:read'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    const tickets = await SupportTicket.find(filter)
      .populate('customerId', 'name phone email')
      .populate('orderId', 'orderNumber status')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, data: tickets });
  }),
);

adminRouter.post(
  '/support/tickets/:id/reply',
  requirePermission('support:manage'),
  validate({
    body: z.object({
      body: z.string().trim().min(2).max(1500),
      status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
      resolutionNotes: z.string().max(600).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const ticket = await SupportTicket.findById(req.params.id);
    if (!ticket) throw Errors.notFound('Ticket not found');
    ticket.messages.push({
      senderId: new mongoose.Types.ObjectId(req.auth!.userId),
      senderRole: req.auth!.role,
      body: req.body.body,
      at: new Date(),
    });
    if (req.body.status) ticket.status = req.body.status;
    if (req.body.resolutionNotes) ticket.resolutionNotes = req.body.resolutionNotes;
    if (req.body.status === 'resolved') ticket.resolvedAt = new Date();
    await ticket.save();
    await notifyUser({
      userId: ticket.customerId,
      title: `Support Update: ${ticket.ticketNumber}`,
      body: req.body.body.slice(0, 140),
      type: 'support',
      data: { ticketId: String(ticket._id) },
    });
    res.json({ success: true, data: ticket });
  }),
);

// ==========================================
// Module 14: Promotions (Coupons & Banners)
// ==========================================

adminRouter.get(
  '/coupons',
  requirePermission('promotions:read'),
  asyncHandler(async (_req, res) => {
    const coupons = await Coupon.find().sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: coupons });
  }),
);

adminRouter.post(
  '/coupons',
  requirePermission('promotions:write'),
  validate({
    body: z.object({
      code: z.string().trim().min(3).max(32),
      description: z.string().trim().min(3).max(240),
      discountType: z.enum(['flat', 'percent']),
      discountValue: z.number().positive(),
      minOrderAmount: z.number().min(0).default(0),
      maxDiscountAmount: z.number().min(0).optional(),
      usageLimit: z.number().int().min(1).default(1000),
      perUserLimit: z.number().int().min(1).default(1),
      startsAt: z.string(),
      endsAt: z.string(),
      isActive: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const coupon = await Coupon.create({
      ...req.body,
      code: req.body.code.toUpperCase(),
      startsAt: new Date(req.body.startsAt),
      endsAt: new Date(req.body.endsAt),
    });
    await recordAudit({ req, action: 'coupon.created', resource: 'coupon', resourceId: String(coupon._id) });
    res.status(201).json({ success: true, data: coupon });
  }),
);

adminRouter.patch(
  '/coupons/:id',
  requirePermission('promotions:write'),
  asyncHandler(async (req, res) => {
    const coupon = await Coupon.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
    if (!coupon) throw Errors.notFound('Coupon not found');
    res.json({ success: true, data: coupon });
  }),
);

adminRouter.get(
  '/banners',
  requirePermission('promotions:read'),
  asyncHandler(async (_req, res) => {
    const banners = await Banner.find().sort({ sortOrder: 1, createdAt: -1 }).lean();
    res.json({ success: true, data: banners });
  }),
);

adminRouter.post(
  '/banners',
  requirePermission('promotions:write'),
  validate({
    body: z.object({
      title: z.string().trim().min(2).max(120),
      subtitle: z.string().max(220).optional(),
      imageUrl: z.string().min(5).max(500),
      ctaText: z.string().max(40).optional(),
      targetType: z.enum(['category', 'product', 'coupon', 'url']).default('category'),
      targetValue: z.string().max(300).optional(),
      sortOrder: z.number().int().default(0),
      isActive: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const banner = await Banner.create(req.body);
    await cacheDeletePrefix('catalog:banners:');
    res.status(201).json({ success: true, data: banner });
  }),
);

adminRouter.patch(
  '/banners/:id',
  requirePermission('promotions:write'),
  asyncHandler(async (req, res) => {
    const banner = await Banner.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
    if (!banner) throw Errors.notFound('Banner not found');
    await cacheDeletePrefix('catalog:banners:');
    res.json({ success: true, data: banner });
  }),
);

// ==========================================
// Module 15: Reports & Exportable CSV Records
// ==========================================

adminRouter.get(
  '/reports/:type',
  requirePermission('reports:read'),
  asyncHandler(async (req, res) => {
    const type = req.params.type;
    const format = req.query.format === 'csv' ? 'csv' : 'json';
    const fromDate = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : new Date(Date.now() - 30 * 86400000);
    const toDate = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : new Date();

    let headers: string[] = [];
    let rows: Array<Record<string, unknown>> = [];

    if (type === 'sales') {
      const orders = await Order.find({ createdAt: { $gte: fromDate, $lte: toDate } }).sort({ createdAt: -1 }).limit(5000).lean();
      headers = ['orderNumber', 'date', 'status', 'paymentMethod', 'paymentStatus', 'subtotal', 'discount', 'deliveryFee', 'taxTotal', 'grandTotal', 'pincode'];
      rows = orders.map((o) => ({
        orderNumber: o.orderNumber,
        date: o.createdAt.toISOString(),
        status: o.status,
        paymentMethod: o.payment.method,
        paymentStatus: o.payment.status,
        subtotal: o.pricing.subtotal,
        discount: o.pricing.discount,
        deliveryFee: o.pricing.deliveryFee,
        taxTotal: o.pricing.taxTotal,
        grandTotal: o.pricing.grandTotal,
        pincode: o.deliveryAddress.pincode,
      }));
    } else if (type === 'procurement' || type === 'farmer-purchases') {
      const pos = await Procurement.find({ procurementDate: { $gte: fromDate, $lte: toDate } })
        .populate('farmerId', 'name farmName farmerCode')
        .sort({ procurementDate: -1 })
        .limit(5000)
        .lean();
      headers = ['purchaseOrderNumber', 'farmer', 'procurementDate', 'status', 'estimatedCost', 'payableCost', 'paidAmount', 'paymentStatus'];
      rows = pos.map((p) => {
        const farmer = p.farmerId as unknown as { name?: string; farmerCode?: string };
        return {
          purchaseOrderNumber: p.purchaseOrderNumber,
          farmer: `${farmer?.name ?? ''} (${farmer?.farmerCode ?? ''})`,
          procurementDate: p.procurementDate.toISOString().slice(0, 10),
          status: p.status,
          estimatedCost: p.totalEstimatedCost,
          payableCost: p.totalPayableCost,
          paidAmount: p.paidAmount,
          paymentStatus: p.paymentStatus,
        };
      });
    } else if (type === 'inventory') {
      const products = await Product.find().populate('categoryId', 'name').sort({ name: 1 }).lean();
      headers = ['sku', 'name', 'category', 'unit', 'availableStock', 'lowStockThreshold', 'purchasePrice', 'sellingPrice', 'stockValue'];
      rows = products.map((p) => ({
        sku: p.sku,
        name: p.name,
        category: (p.categoryId as unknown as { name?: string })?.name ?? '',
        unit: p.unit,
        availableStock: p.availableStock,
        lowStockThreshold: p.lowStockThreshold,
        purchasePrice: p.purchasePrice,
        sellingPrice: p.sellingPrice,
        stockValue: Math.round(p.availableStock * p.purchasePrice * 100) / 100,
      }));
    } else if (type === 'wastage') {
      const adjs = await StockAdjustment.find({
        type: { $in: ['wastage', 'damage', 'expiry'] },
        createdAt: { $gte: fromDate, $lte: toDate },
      })
        .populate('productId', 'name sku unit')
        .sort({ createdAt: -1 })
        .limit(5000)
        .lean();
      headers = ['date', 'sku', 'product', 'type', 'quantityDelta', 'costImpact', 'reason'];
      rows = adjs.map((a) => {
        const prod = a.productId as unknown as { sku?: string; name?: string };
        return {
          date: a.createdAt.toISOString(),
          sku: prod?.sku ?? '',
          product: prod?.name ?? '',
          type: a.type,
          quantityDelta: a.quantityDelta,
          costImpact: a.costImpact,
          reason: a.reason,
        };
      });
    } else {
      throw Errors.badRequest('Unknown report type. Use: sales, procurement, farmer-purchases, inventory, wastage');
    }

    if (format === 'csv') {
      await recordAudit({ req, action: 'report.exported_csv', resource: 'report', resourceId: type });
      const csv = toCsv(headers, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="farmfresh-${type}-report.csv"`);
      res.send(csv);
      return;
    }

    res.json({ success: true, data: { type, headers, rows, count: rows.length } });
  }),
);

// ==========================================
// Module 16: Admin Users, RBAC, Settings & Audit Logs
// ==========================================

adminRouter.get(
  '/users',
  requirePermission('admins:manage'),
  asyncHandler(async (_req, res) => {
    const users = await User.find({ role: { $ne: 'customer' }, isDeleted: false })
      .select('-fcmTokens')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, data: users });
  }),
);

adminRouter.post(
  '/users',
  requirePermission('admins:manage'),
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120),
      email: z.string().email().trim().toLowerCase(),
      phone: z.string().trim().optional(),
      password: z.string().min(8).max(128),
      role: z.enum(ROLES).refine((r) => r !== 'customer', 'Use customer OTP registration for customers'),
      vehicleNumber: z.string().optional(),
      zone: z.string().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const user = await User.create({
      name: req.body.name,
      email: req.body.email,
      phone: req.body.phone,
      passwordHash,
      role: req.body.role,
      riderMeta: req.body.role === 'rider' ? { vehicleNumber: req.body.vehicleNumber, zone: req.body.zone, availability: 'online', activeOrdersCount: 0 } : undefined,
    });
    await recordAudit({ req, action: 'admin_user.created', resource: 'user', resourceId: String(user._id), metadata: { role: req.body.role } });
    res.status(201).json({
      success: true,
      data: { id: user._id, name: user.name, email: user.email, role: user.role, isActive: user.isActive },
    });
  }),
);

adminRouter.patch(
  '/users/:id',
  requirePermission('admins:manage'),
  validate({
    body: z.object({
      role: z.enum(ROLES).optional(),
      isActive: z.boolean().optional(),
      name: z.string().trim().min(2).max(120).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const user = await User.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true }).lean();
    if (!user) throw Errors.notFound('Admin user not found');
    await recordAudit({ req, action: 'admin_user.updated', resource: 'user', resourceId: req.params.id, metadata: req.body });
    res.json({ success: true, data: user });
  }),
);

adminRouter.get(
  '/settings',
  requirePermission('settings:manage'),
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await getBusinessSettings() });
  }),
);

adminRouter.patch(
  '/settings',
  requirePermission('settings:manage'),
  asyncHandler(async (req, res) => {
    const allowedKeys = [
      'businessName',
      'supportPhone',
      'supportEmail',
      'codEnabled',
      'codMaxOrderAmount',
      'onlinePaymentEnabled',
      'deliveryFee',
      'freeDeliveryThreshold',
      'minOrderAmount',
      'cancellationWindowMinutes',
      'serviceablePincodes',
      'gstNumber',
      'notifications',
    ];
    const update: Record<string, unknown> = { updatedBy: req.auth!.userId };
    for (const key of allowedKeys) {
      if (req.body[key] !== undefined) update[key] = req.body[key];
    }
    const settings = await BusinessSetting.findOneAndUpdate(
      { key: 'global' },
      { $set: update },
      { new: true, upsert: true },
    ).lean();
    await invalidateSettingsCache();
    await recordAudit({ req, action: 'settings.updated', resource: 'settings', resourceId: 'global', metadata: update });
    res.json({ success: true, data: settings });
  }),
);

adminRouter.get(
  '/audit-logs',
  requirePermission('audit:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 40, 200);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.resource === 'string' && req.query.resource) filter.resource = req.query.resource;
    if (typeof req.query.action === 'string' && req.query.action) filter.action = { $regex: req.query.action, $options: 'i' };

    const [items, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      AuditLog.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);
