import mongoose from 'mongoose';
import { Product } from '../models/Product';
import { Coupon } from '../models/Coupon';
import { Order } from '../models/Order';
import { getBusinessSettings } from './settings.service';
import { Errors } from '../utils/errors';

export interface PricedLineItem {
  productId: mongoose.Types.ObjectId;
  sku: string;
  name: string;
  unit: string;
  imageUrl?: string;
  quantity: number;
  unitPrice: number;
  mrp: number;
  taxPercent: number;
  taxAmount: number;
  lineSubtotal: number;
  availableStock: number;
  inStock: boolean;
}

export interface CartPriceSummary {
  items: PricedLineItem[];
  pricing: {
    subtotal: number;
    discount: number;
    couponCode?: string;
    deliveryFee: number;
    taxTotal: number;
    grandTotal: number;
    freeDeliveryRemaining: number;
  };
  warnings: string[];
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function calculateOrderPricing(params: {
  userId: string;
  items: Array<{ productId: string | mongoose.Types.ObjectId; quantity: number }>;
  couponCode?: string;
  deliveryFeeOverride?: number;
  strictStock?: boolean;
}): Promise<CartPriceSummary> {
  const settings = await getBusinessSettings();
  const warnings: string[] = [];

  if (params.items.length === 0) {
    return {
      items: [],
      pricing: {
        subtotal: 0,
        discount: 0,
        deliveryFee: 0,
        taxTotal: 0,
        grandTotal: 0,
        freeDeliveryRemaining: settings.freeDeliveryThreshold,
      },
      warnings,
    };
  }

  const productIds = params.items.map((i) => new mongoose.Types.ObjectId(String(i.productId)));
  const products = await Product.find({ _id: { $in: productIds } }).lean();
  const productMap = new Map(products.map((p) => [String(p._id), p]));

  const pricedItems: PricedLineItem[] = [];
  let subtotal = 0;
  let taxTotal = 0;

  for (const item of params.items) {
    const prod = productMap.get(String(item.productId));
    if (!prod || !prod.isActive) {
      if (params.strictStock) {
        throw Errors.badRequest(`Product ${String(item.productId)} is unavailable`);
      }
      warnings.push('One or more items in your cart are no longer available.');
      continue;
    }

    const qty = roundMoney(item.quantity);
    if (qty < prod.minOrderQty || qty > prod.maxOrderQty) {
      if (params.strictStock) {
        throw Errors.badRequest(
          `${prod.name} quantity must be between ${prod.minOrderQty} and ${prod.maxOrderQty} ${prod.unit}`,
        );
      }
    }

    const inStock = prod.availableStock >= qty;
    if (!inStock) {
      if (params.strictStock) {
        throw Errors.conflict(
          `Insufficient stock for ${prod.name}. Available: ${prod.availableStock} ${prod.unit}`,
          'OUT_OF_STOCK',
        );
      }
      warnings.push(`${prod.name} has only ${prod.availableStock} ${prod.unit} available.`);
    }

    const lineSubtotal = roundMoney(prod.sellingPrice * qty);
    const taxAmount = roundMoney((lineSubtotal * (prod.taxPercent ?? 0)) / 100);
    subtotal += lineSubtotal;
    taxTotal += taxAmount;

    pricedItems.push({
      productId: prod._id as mongoose.Types.ObjectId,
      sku: prod.sku,
      name: prod.name,
      unit: prod.unit,
      imageUrl: prod.images?.[0],
      quantity: qty,
      unitPrice: prod.sellingPrice,
      mrp: prod.mrp,
      taxPercent: prod.taxPercent ?? 0,
      taxAmount,
      lineSubtotal,
      availableStock: prod.availableStock,
      inStock,
    });
  }

  subtotal = roundMoney(subtotal);
  taxTotal = roundMoney(taxTotal);

  let discount = 0;
  let appliedCouponCode: string | undefined;

  if (params.couponCode) {
    const normalized = params.couponCode.trim().toUpperCase();
    const now = new Date();
    const coupon = await Coupon.findOne({
      code: normalized,
      isActive: true,
      startsAt: { $lte: now },
      endsAt: { $gte: now },
    }).lean();

    if (!coupon) {
      if (params.strictStock) throw Errors.badRequest('Coupon code is invalid or expired', undefined, 'INVALID_COUPON');
      warnings.push(`Coupon ${normalized} is invalid or expired.`);
    } else if (coupon.usedCount >= coupon.usageLimit) {
      if (params.strictStock) throw Errors.badRequest('Coupon usage limit reached', undefined, 'COUPON_EXHAUSTED');
      warnings.push(`Coupon ${normalized} usage limit reached.`);
    } else if (subtotal < coupon.minOrderAmount) {
      if (params.strictStock) {
        throw Errors.badRequest(
          `Minimum order amount of ₹${coupon.minOrderAmount} required for coupon ${normalized}`,
          undefined,
          'COUPON_MIN_ORDER',
        );
      }
      warnings.push(`Add ₹${roundMoney(coupon.minOrderAmount - subtotal)} more to use ${normalized}.`);
    } else {
      const priorUses = await Order.countDocuments({
        customerId: params.userId,
        'pricing.couponCode': normalized,
        status: { $nin: ['cancelled', 'refunded'] },
      });
      if (priorUses >= coupon.perUserLimit) {
        if (params.strictStock) {
          throw Errors.badRequest(`Coupon ${normalized} usage limit reached for your account`, undefined, 'COUPON_USER_LIMIT');
        }
        warnings.push(`You have already used coupon ${normalized}.`);
      } else {
        if (coupon.discountType === 'flat') {
          discount = coupon.discountValue;
        } else {
          discount = (subtotal * coupon.discountValue) / 100;
          if (coupon.maxDiscountAmount !== undefined) {
            discount = Math.min(discount, coupon.maxDiscountAmount);
          }
        }
        discount = roundMoney(Math.min(discount, subtotal));
        appliedCouponCode = coupon.code;
      }
    }
  }

  const baseDeliveryFee = params.deliveryFeeOverride ?? settings.deliveryFee;
  const freeThreshold = settings.freeDeliveryThreshold;
  const taxableAfterDiscount = Math.max(0, subtotal - discount);
  const deliveryFee =
    subtotal === 0 ? 0 : taxableAfterDiscount >= freeThreshold ? 0 : roundMoney(baseDeliveryFee);
  const freeDeliveryRemaining = roundMoney(Math.max(0, freeThreshold - taxableAfterDiscount));
  const grandTotal = roundMoney(Math.max(0, subtotal - discount + taxTotal + deliveryFee));

  return {
    items: pricedItems,
    pricing: {
      subtotal,
      discount,
      couponCode: appliedCouponCode,
      deliveryFee,
      taxTotal,
      grandTotal,
      freeDeliveryRemaining,
    },
    warnings,
  };
}
