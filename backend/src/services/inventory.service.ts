import mongoose from 'mongoose';
import { Product } from '../models/Product';
import { InventoryBatch } from '../models/InventoryBatch';
import { StockAdjustment } from '../models/StockAdjustment';
import { IOrderBatchAllocation } from '../models/Order';
import { Errors } from '../utils/errors';

/**
 * Atomically reserves/deducts product stock and allocates active inventory batches
 * using FEFO (First Expired, First Out) ordering for perishable vegetables.
 */
export async function deductStockFEFO(params: {
  productId: mongoose.Types.ObjectId;
  productName: string;
  quantity: number;
  orderId: mongoose.Types.ObjectId;
  actorId: string;
  session: mongoose.ClientSession | null;
}): Promise<IOrderBatchAllocation[]> {
  const { productId, productName, quantity, orderId, actorId, session } = params;

  // Guarded atomic conditional decrement prevents overselling under high concurrency
  const updatedProduct = await Product.findOneAndUpdate(
    { _id: productId, availableStock: { $gte: quantity } },
    { $inc: { availableStock: -quantity } },
    { new: true, session: session ?? undefined },
  );

  if (!updatedProduct) {
    throw Errors.conflict(`Insufficient stock for ${productName}`, 'OUT_OF_STOCK');
  }

  let remaining = quantity;
  const allocations: IOrderBatchAllocation[] = [];

  const batches = await InventoryBatch.find({
    productId,
    status: 'active',
    remainingQty: { $gt: 0 },
  })
    .sort({ expiresAt: 1, receivedAt: 1 })
    .session(session ?? null);

  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(batch.remainingQty, remaining);
    const newRem = Math.round((batch.remainingQty - take) * 1000) / 1000;
    batch.remainingQty = newRem;
    if (newRem <= 0) {
      batch.status = 'depleted';
    }
    await batch.save({ session: session ?? undefined });

    allocations.push({
      batchId: batch._id as mongoose.Types.ObjectId,
      batchCode: batch.batchCode,
      qty: take,
    });
    remaining = Math.round((remaining - take) * 1000) / 1000;
  }

  if (remaining > 0) {
    throw Errors.conflict(
      `Insufficient batch inventory for ${productName}`,
      'BATCH_STOCK_INSUFFICIENT',
    );
  }

  await StockAdjustment.create(
    [
      {
        productId,
        batchId: allocations[0]?.batchId,
        orderId,
        type: 'sale',
        quantityDelta: -quantity,
        reason: `Order fulfillment deduction`,
        costImpact: Math.round(quantity * updatedProduct.purchasePrice * 100) / 100,
        performedBy: actorId,
      },
    ],
    { session: session ?? undefined },
  );

  return allocations;
}

/**
 * Restores stock and batch quantities when an order is cancelled or refunded.
 */
export async function restoreStockFromOrder(params: {
  items: Array<{
    productId: mongoose.Types.ObjectId;
    quantity: number;
    batchAllocations?: IOrderBatchAllocation[];
  }>;
  orderId: mongoose.Types.ObjectId;
  actorId: string;
  reason: string;
  session: mongoose.ClientSession | null;
}): Promise<void> {
  for (const item of params.items) {
    await Product.findByIdAndUpdate(
      item.productId,
      { $inc: { availableStock: item.quantity } },
      { session: params.session ?? undefined },
    );

    if (item.batchAllocations && item.batchAllocations.length > 0) {
      for (const alloc of item.batchAllocations) {
        await InventoryBatch.findByIdAndUpdate(
          alloc.batchId,
          { $inc: { remainingQty: alloc.qty }, $set: { status: 'active' } },
          { session: params.session ?? undefined },
        );
      }
    }

    await StockAdjustment.create(
      [
        {
          productId: item.productId,
          orderId: params.orderId,
          type: 'return',
          quantityDelta: item.quantity,
          reason: params.reason,
          costImpact: 0,
          performedBy: params.actorId,
        },
      ],
      { session: params.session ?? undefined },
    );
  }
}
