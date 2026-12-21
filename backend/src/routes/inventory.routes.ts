import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Category } from '../models/Category';
import { Product } from '../models/Product';
import { InventoryBatch } from '../models/InventoryBatch';
import { StockAdjustment } from '../models/StockAdjustment';
import { Order } from '../models/Order';
import { authenticate, requirePermission } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { cacheDeletePrefix } from '../config/redis';
import { buildPaginationMeta, parsePagination } from '../utils/pagination';
import { recordAudit } from '../services/audit.service';
import { notifyUser } from '../services/notification.service';
import { Errors } from '../utils/errors';

export const inventoryRouter = Router();

inventoryRouter.use(authenticate);

// ==========================================
// Module 9: Categories, Products & Inventory
// ==========================================

inventoryRouter.get(
  '/categories',
  requirePermission('catalog:read'),
  asyncHandler(async (_req, res) => {
    const categories = await Category.find().sort({ sortOrder: 1, name: 1 }).lean();
    res.json({ success: true, data: categories });
  }),
);

inventoryRouter.post(
  '/categories',
  requirePermission('catalog:write'),
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(80),
      slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/),
      description: z.string().max(300).optional(),
      imageUrl: z.string().url().optional().or(z.literal('')),
      sortOrder: z.number().int().default(0),
      isActive: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const cat = await Category.create(req.body);
    await cacheDeletePrefix('catalog:');
    await recordAudit({ req, action: 'category.created', resource: 'category', resourceId: String(cat._id) });
    res.status(201).json({ success: true, data: cat });
  }),
);

inventoryRouter.patch(
  '/categories/:id',
  requirePermission('catalog:write'),
  asyncHandler(async (req, res) => {
    const cat = await Category.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
    if (!cat) throw Errors.notFound('Category not found');
    await cacheDeletePrefix('catalog:');
    res.json({ success: true, data: cat });
  }),
);

inventoryRouter.get(
  '/products',
  requirePermission('catalog:read'),
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 30, 100);
    const filter: Record<string, unknown> = {};
    if (typeof req.query.q === 'string' && req.query.q.trim()) {
      const escaped = req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [{ name: { $regex: escaped, $options: 'i' } }, { sku: { $regex: escaped, $options: 'i' } }];
    }
    if (req.query.lowStock === 'true') {
      filter.$expr = { $lte: ['$availableStock', '$lowStockThreshold'] };
    }
    if (typeof req.query.categoryId === 'string' && req.query.categoryId) filter.categoryId = req.query.categoryId;

    const [items, total] = await Promise.all([
      Product.find(filter).populate('categoryId', 'name slug').sort({ updatedAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);
    res.json({ success: true, data: items, meta: buildPaginationMeta(page, limit, total) });
  }),
);

const productSchema = z.object({
  sku: z.string().trim().min(2).max(40),
  name: z.string().trim().min(2).max(140),
  slug: z.string().trim().min(2).max(140).regex(/^[a-z0-9-]+$/),
  categoryId: z.string().regex(/^[0-9a-fA-F]{24}$/),
  description: z.string().max(1000).optional(),
  unit: z.enum(['kg', 'g', 'bunch', 'piece', 'pack']).default('kg'),
  unitStep: z.number().min(0.1).default(0.5),
  minOrderQty: z.number().min(0.1).default(0.5),
  maxOrderQty: z.number().min(0.5).default(20),
  purchasePrice: z.number().min(0),
  mrp: z.number().min(0),
  sellingPrice: z.number().min(0),
  taxPercent: z.number().min(0).max(28).default(0),
  availableStock: z.number().min(0).default(0),
  lowStockThreshold: z.number().min(0).default(10),
  images: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
  originFarm: z.string().max(140).optional(),
  isOrganic: z.boolean().default(false),
  isFeatured: z.boolean().default(false),
  isActive: z.boolean().default(true),
  shelfLifeDays: z.number().int().min(1).default(4),
});

inventoryRouter.post(
  '/products',
  requirePermission('catalog:write'),
  validate({ body: productSchema }),
  asyncHandler(async (req, res) => {
    const product = await Product.create(req.body);
    await cacheDeletePrefix('catalog:');
    await recordAudit({ req, action: 'product.created', resource: 'product', resourceId: String(product._id) });
    res.status(201).json({ success: true, data: product });
  }),
);

inventoryRouter.patch(
  '/products/:id',
  requirePermission('catalog:write'),
  validate({ body: productSchema.partial() }),
  asyncHandler(async (req, res) => {
    const product = await Product.findByIdAndUpdate(req.params.id, { $set: req.body }, { new: true, runValidators: true });
    if (!product) throw Errors.notFound('Product not found');
    await cacheDeletePrefix('catalog:');
    await recordAudit({ req, action: 'product.updated', resource: 'product', resourceId: String(product._id), metadata: req.body });
    res.json({ success: true, data: product });
  }),
);

inventoryRouter.get(
  '/batches',
  requirePermission('inventory:read'),
  asyncHandler(async (req, res) => {
    const filter: Record<string, unknown> = {};
    if (typeof req.query.status === 'string' && req.query.status) filter.status = req.query.status;
    if (typeof req.query.productId === 'string' && req.query.productId) filter.productId = req.query.productId;
    if (req.query.expiringSoon === 'true') {
      filter.status = 'active';
      filter.expiresAt = { $lte: new Date(Date.now() + 48 * 3600 * 1000) };
    }
    const batches = await InventoryBatch.find(filter)
      .populate('productId', 'name sku unit')
      .populate('farmerId', 'name farmName')
      .sort({ expiresAt: 1 })
      .limit(200)
      .lean();
    res.json({ success: true, data: batches });
  }),
);

inventoryRouter.get(
  '/adjustments',
  requirePermission('inventory:read'),
  asyncHandler(async (_req, res) => {
    const items = await StockAdjustment.find()
      .populate('productId', 'name sku unit')
      .populate('performedBy', 'name role')
      .sort({ createdAt: -1 })
      .limit(150)
      .lean();
    res.json({ success: true, data: items });
  }),
);

inventoryRouter.post(
  '/adjustments',
  requirePermission('inventory:write'),
  validate({
    body: z.object({
      productId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      batchId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
      type: z.enum(['wastage', 'damage', 'expiry', 'manual_add', 'manual_deduct']),
      quantity: z.number().positive(),
      reason: z.string().trim().min(3).max(300),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { productId, batchId, type, quantity, reason } = req.body as {
      productId: string;
      batchId?: string;
      type: 'wastage' | 'damage' | 'expiry' | 'manual_add' | 'manual_deduct';
      quantity: number;
      reason: string;
    };
    const isAdd = type === 'manual_add';
    const delta = isAdd ? quantity : -quantity;

    const product = await Product.findById(productId);
    if (!product) throw Errors.notFound('Product not found');
    const newStock = Math.round((product.availableStock + delta) * 1000) / 1000;
    if (newStock < 0) {
      throw Errors.badRequest(`Adjustment would make stock negative (current: ${product.availableStock})`);
    }
    product.availableStock = newStock;
    await product.save();

    if (batchId) {
      const batch = await InventoryBatch.findById(batchId);
      if (batch) {
        batch.remainingQty = Math.max(0, Math.round((batch.remainingQty + delta) * 1000) / 1000);
        if (batch.remainingQty === 0) batch.status = type === 'expiry' ? 'expired' : 'depleted';
        await batch.save();
      }
    }

    const adj = await StockAdjustment.create({
      productId,
      batchId,
      type,
      quantityDelta: delta,
      reason,
      costImpact: Math.round(quantity * product.purchasePrice * 100) / 100,
      performedBy: req.auth!.userId,
    });

    await cacheDeletePrefix('catalog:products:');
    await recordAudit({ req, action: 'inventory.adjusted', resource: 'product', resourceId: productId, metadata: { type, delta, reason } });
    res.status(201).json({ success: true, data: { adjustment: adj, availableStock: product.availableStock } });
  }),
);

// ==========================================
// Module 10: Order Fulfillment Queue
// ==========================================

inventoryRouter.get(
  '/fulfillment/queue',
  requirePermission('fulfillment:read'),
  asyncHandler(async (_req, res) => {
    const queue = await Order.find({
      status: { $in: ['confirmed', 'picking', 'packed', 'ready_for_delivery'] },
    })
      .sort({ 'deliverySlot.date': 1, 'deliverySlot.startTime': 1, createdAt: 1 })
      .limit(200)
      .lean();
    res.json({ success: true, data: queue });
  }),
);

inventoryRouter.post(
  '/fulfillment/:orderId/start-picking',
  requirePermission('fulfillment:write'),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.orderId, status: 'confirmed' });
    if (!order) throw Errors.badRequest('Order is not in confirmed state');
    order.status = 'picking';
    order.fulfillment.pickerId = new mongoose.Types.ObjectId(req.auth!.userId);
    order.fulfillment.pickingStartedAt = new Date();
    order.statusHistory.push({ status: 'picking', note: 'Warehouse picking started', actorId: new mongoose.Types.ObjectId(req.auth!.userId), at: new Date() });
    await order.save();
    await notifyUser({
      userId: order.customerId,
      title: 'Order Being Packed',
      body: `Fresh vegetables for ${order.orderNumber} are being picked from our cold store.`,
      type: 'order',
      data: { orderId: String(order._id) },
    });
    res.json({ success: true, data: order });
  }),
);

inventoryRouter.post(
  '/fulfillment/:orderId/pack-verify',
  requirePermission('fulfillment:write'),
  validate({
    body: z.object({
      bagCount: z.number().int().min(1).default(1),
      notes: z.string().max(400).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.orderId, status: { $in: ['picking', 'confirmed'] } });
    if (!order) throw Errors.badRequest('Order cannot be packed from its current state');
    order.items.forEach((item) => {
      item.pickedQty = item.quantity;
      item.packedVerified = true;
    });
    order.fulfillment.packerId = new mongoose.Types.ObjectId(req.auth!.userId);
    order.fulfillment.packedAt = new Date();
    order.fulfillment.verifiedAt = new Date();
    order.fulfillment.bagCount = req.body.bagCount;
    order.fulfillment.notes = req.body.notes;
    order.status = 'ready_for_delivery';
    order.statusHistory.push({
      status: 'ready_for_delivery',
      note: `Packed & verified (${req.body.bagCount} bag(s))`,
      actorId: new mongoose.Types.ObjectId(req.auth!.userId),
      at: new Date(),
    });
    await order.save();
    await recordAudit({ req, action: 'fulfillment.packed_verified', resource: 'order', resourceId: String(order._id) });
    res.json({ success: true, data: order });
  }),
);
