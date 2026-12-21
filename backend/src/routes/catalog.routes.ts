import { Router } from 'express';
import { Category } from '../models/Category';
import { Product } from '../models/Product';
import { Banner } from '../models/Banner';
import { Coupon } from '../models/Coupon';
import { DeliverySlot } from '../models/DeliverySlot';
import { Order } from '../models/Order';
import { cacheGet, cacheSet } from '../config/redis';
import { asyncHandler } from '../middleware/errorHandler';
import { getBusinessSettings } from '../services/settings.service';
import { buildPaginationMeta, parsePagination } from '../utils/pagination';
import { Errors } from '../utils/errors';

export const catalogRouter = Router();

// GET /api/v1/catalog/config (public safe settings for mobile app)
catalogRouter.get(
  '/config',
  asyncHandler(async (_req, res) => {
    const s = await getBusinessSettings();
    res.json({
      success: true,
      data: {
        businessName: s.businessName,
        supportPhone: s.supportPhone,
        supportEmail: s.supportEmail,
        currency: s.currency,
        codEnabled: s.codEnabled,
        codMaxOrderAmount: s.codMaxOrderAmount,
        onlinePaymentEnabled: s.onlinePaymentEnabled,
        deliveryFee: s.deliveryFee,
        freeDeliveryThreshold: s.freeDeliveryThreshold,
        minOrderAmount: s.minOrderAmount,
        serviceablePincodes: s.serviceablePincodes,
      },
    });
  }),
);

// GET /api/v1/catalog/categories
catalogRouter.get(
  '/categories',
  asyncHandler(async (_req, res) => {
    const cacheKey = 'catalog:categories:active';
    const cached = await cacheGet(cacheKey);
    if (cached) {
      res.json({ success: true, data: cached });
      return;
    }
    const categories = await Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 }).lean();
    await cacheSet(cacheKey, categories, 120);
    res.json({ success: true, data: categories });
  }),
);

// GET /api/v1/catalog/banners
catalogRouter.get(
  '/banners',
  asyncHandler(async (_req, res) => {
    const cacheKey = 'catalog:banners:active';
    const cached = await cacheGet(cacheKey);
    if (cached) {
      res.json({ success: true, data: cached });
      return;
    }
    const now = new Date();
    const banners = await Banner.find({
      isActive: true,
      $and: [
        { $or: [{ startsAt: { $exists: false } }, { startsAt: null }, { startsAt: { $lte: now } }] },
        { $or: [{ endsAt: { $exists: false } }, { endsAt: null }, { endsAt: { $gte: now } }] },
      ],
    })
      .sort({ sortOrder: 1, createdAt: -1 })
      .lean();
    await cacheSet(cacheKey, banners, 120);
    res.json({ success: true, data: banners });
  }),
);

// GET /api/v1/catalog/coupons
catalogRouter.get(
  '/coupons',
  asyncHandler(async (_req, res) => {
    const now = new Date();
    const coupons = await Coupon.find({
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gte: now },
    })
      .select('code description discountType discountValue minOrderAmount maxDiscountAmount endsAt')
      .sort({ minOrderAmount: 1 })
      .lean();
    res.json({ success: true, data: coupons });
  }),
);

// GET /api/v1/catalog/products
catalogRouter.get(
  '/products',
  asyncHandler(async (req, res) => {
    const { page, limit, skip } = parsePagination(req.query as Record<string, unknown>, 20, 100);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : '';
    const featured = req.query.featured === 'true';
    const organic = req.query.organic === 'true';
    const seasonal = req.query.seasonal === 'true';
    const readyToCook = req.query.readyToCook === 'true';
    const bestSeller = req.query.bestSeller === 'true';
    const inStockOnly = req.query.inStock === 'true';
    const minPrice = req.query.minPrice ? Number(req.query.minPrice) : undefined;
    const maxPrice = req.query.maxPrice ? Number(req.query.maxPrice) : undefined;
    const sortParam = typeof req.query.sort === 'string' ? req.query.sort : 'featured';

    const cacheKey = `catalog:products:${JSON.stringify({ page, limit, q, categoryId, featured, organic, seasonal, readyToCook, bestSeller, inStockOnly, minPrice, maxPrice, sortParam })}`;
    const cached = await cacheGet(cacheKey);
    if (cached) {
      res.json(cached);
      return;
    }

    const filter: Record<string, unknown> = { isActive: true };
    if (categoryId) filter.categoryId = categoryId;
    if (featured) filter.isFeatured = true;
    if (organic) filter.isOrganic = true;
    if (seasonal) filter.isSeasonal = true;
    if (readyToCook) filter.isReadyToCook = true;
    if (bestSeller) filter.isBestSeller = true;
    if (inStockOnly) filter.availableStock = { $gt: 0 };
    if (Number.isFinite(minPrice) || Number.isFinite(maxPrice)) {
      const priceFilter: Record<string, number> = {};
      if (Number.isFinite(minPrice)) priceFilter.$gte = minPrice as number;
      if (Number.isFinite(maxPrice)) priceFilter.$lte = maxPrice as number;
      filter.sellingPrice = priceFilter;
    }
    if (q) {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      filter.$or = [
        { name: { $regex: safe, $options: 'i' } },
        { kannadaName: { $regex: safe, $options: 'i' } },
        { tags: { $regex: safe, $options: 'i' } },
        { sku: { $regex: safe, $options: 'i' } },
      ];
    }

    let sort: Record<string, 1 | -1> = { isFeatured: -1, createdAt: -1 };
    if (sortParam === 'price_asc') sort = { sellingPrice: 1 };
    else if (sortParam === 'price_desc') sort = { sellingPrice: -1 };
    else if (sortParam === 'newest') sort = { createdAt: -1 };
    else if (sortParam === 'name_asc') sort = { name: 1 };

    const [items, total] = await Promise.all([
      Product.find(filter)
        .populate('categoryId', 'name slug')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(filter),
    ]);

    const response = {
      success: true,
      data: items.map((p) => ({
        ...p,
        stockStatus: p.availableStock <= 0 ? 'out_of_stock' : p.availableStock <= p.lowStockThreshold ? 'low_stock' : 'in_stock',
      })),
      meta: buildPaginationMeta(page, limit, total),
    };

    await cacheSet(cacheKey, response, 30);
    res.json(response);
  }),
);

// GET /api/v1/catalog/products/:idOrSlug
catalogRouter.get(
  '/products/:idOrSlug',
  asyncHandler(async (req, res) => {
    const key = req.params.idOrSlug;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(key);
    const product = await Product.findOne(isObjectId ? { _id: key, isActive: true } : { slug: key.toLowerCase(), isActive: true })
      .populate('categoryId', 'name slug')
      .lean();
    if (!product) throw Errors.notFound('Product not found');
    res.json({
      success: true,
      data: {
        ...product,
        stockStatus:
          product.availableStock <= 0
            ? 'out_of_stock'
            : product.availableStock <= product.lowStockThreshold
              ? 'low_stock'
              : 'in_stock',
      },
    });
  }),
);

// GET /api/v1/catalog/delivery-slots?date=YYYY-MM-DD
catalogRouter.get(
  '/delivery-slots',
  asyncHandler(async (req, res) => {
    const dateStr =
      typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
        ? req.query.date
        : new Date().toISOString().slice(0, 10);

    const targetDate = new Date(`${dateStr}T00:00:00`);
    const dayOfWeek = targetDate.getDay();

    const slots = await DeliverySlot.find({ isActive: true, activeDays: dayOfWeek }).sort({ sortOrder: 1, startTime: 1 }).lean();

    const counts = await Order.aggregate<{ _id: string; booked: number }>([
      {
        $match: {
          'deliverySlot.date': dateStr,
          status: { $nin: ['cancelled', 'refunded'] },
        },
      },
      { $group: { _id: { $toString: '$deliverySlot.slotId' }, booked: { $sum: 1 } } },
    ]);
    const bookedMap = new Map(counts.map((c) => [c._id, c.booked]));

    const data = slots.map((s) => {
      const booked = bookedMap.get(String(s._id)) ?? 0;
      const remainingCapacity = Math.max(0, s.maxOrders - booked);
      return {
        ...s,
        date: dateStr,
        bookedCount: booked,
        remainingCapacity,
        isAvailable: remainingCapacity > 0,
      };
    });

    res.json({ success: true, data });
  }),
);
