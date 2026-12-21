import { Router } from 'express';
import { z } from 'zod';
import { Cart } from '../models/Cart';
import { DeliverySlot } from '../models/DeliverySlot';
import { authenticate } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { calculateOrderPricing } from '../services/pricing.service';

export const cartRouter = Router();

cartRouter.use(authenticate);

async function buildCartResponse(userId: string) {
  let cart = await Cart.findOne({ userId });
  if (!cart) {
    cart = await Cart.create({ userId, items: [] });
  }
  const cartData = cart.toObject();

  let deliveryFeeOverride: number | undefined;
  if (cartData.deliverySlotId) {
    const slot = await DeliverySlot.findById(cartData.deliverySlotId).lean();
    if (slot?.deliveryFeeOverride !== undefined) {
      deliveryFeeOverride = slot.deliveryFeeOverride;
    }
  }

  const summary = await calculateOrderPricing({
    userId,
    items: cartData.items,
    couponCode: cartData.couponCode,
    deliveryFeeOverride,
    strictStock: false,
  });

  return {
    cartId: cartData._id,
    deliveryAddressId: cartData.deliveryAddressId,
    deliverySlotId: cartData.deliverySlotId,
    couponCode: cartData.couponCode,
    ...summary,
  };
}

// GET /api/v1/cart
cartRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const data = await buildCartResponse(req.auth!.userId);
    res.json({ success: true, data });
  }),
);

// PUT /api/v1/cart/items (add or set quantity)
cartRouter.put(
  '/items',
  validate({
    body: z.object({
      productId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      quantity: z.number().min(0).max(100),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { productId, quantity } = req.body as { productId: string; quantity: number };
    const cart = (await Cart.findOne({ userId: req.auth!.userId })) ?? new Cart({ userId: req.auth!.userId, items: [] });

    const idx = cart.items.findIndex((i) => String(i.productId) === productId);
    if (quantity <= 0) {
      if (idx >= 0) cart.items.splice(idx, 1);
    } else if (idx >= 0) {
      cart.items[idx].quantity = quantity;
    } else {
      cart.items.push({ productId: productId as unknown as typeof cart.items[number]['productId'], quantity });
    }
    await cart.save();
    res.json({ success: true, data: await buildCartResponse(req.auth!.userId) });
  }),
);

// DELETE /api/v1/cart/items/:productId
cartRouter.delete(
  '/items/:productId',
  asyncHandler(async (req, res) => {
    const cart = await Cart.findOne({ userId: req.auth!.userId });
    if (cart) {
      cart.items = cart.items.filter((i) => String(i.productId) !== req.params.productId);
      await cart.save();
    }
    res.json({ success: true, data: await buildCartResponse(req.auth!.userId) });
  }),
);

// DELETE /api/v1/cart
cartRouter.delete(
  '/',
  asyncHandler(async (req, res) => {
    await Cart.findOneAndUpdate(
      { userId: req.auth!.userId },
      { $set: { items: [], couponCode: undefined } },
      { upsert: true },
    );
    res.json({ success: true, data: await buildCartResponse(req.auth!.userId) });
  }),
);

// POST /api/v1/cart/coupon
cartRouter.post(
  '/coupon',
  validate({ body: z.object({ code: z.string().trim().min(2).max(40).optional().nullable() }) }),
  asyncHandler(async (req, res) => {
    const code = req.body.code ? String(req.body.code).toUpperCase() : undefined;
    await Cart.findOneAndUpdate({ userId: req.auth!.userId }, { $set: { couponCode: code } }, { upsert: true });
    res.json({ success: true, data: await buildCartResponse(req.auth!.userId) });
  }),
);

// PATCH /api/v1/cart/checkout-selection
cartRouter.patch(
  '/checkout-selection',
  validate({
    body: z.object({
      deliveryAddressId: z.string().optional(),
      deliverySlotId: z.string().regex(/^[0-9a-fA-F]{24}$/).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const updates: Record<string, unknown> = {};
    if (req.body.deliveryAddressId !== undefined) updates.deliveryAddressId = req.body.deliveryAddressId;
    if (req.body.deliverySlotId !== undefined) updates.deliverySlotId = req.body.deliverySlotId;
    await Cart.findOneAndUpdate({ userId: req.auth!.userId }, { $set: updates }, { upsert: true });
    res.json({ success: true, data: await buildCartResponse(req.auth!.userId) });
  }),
);
