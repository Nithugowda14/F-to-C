import mongoose, { Schema, Document } from 'mongoose';

export interface IStockAdjustment extends Document {
  productId: mongoose.Types.ObjectId;
  batchId?: mongoose.Types.ObjectId;
  orderId?: mongoose.Types.ObjectId;
  type: 'receive' | 'sale' | 'wastage' | 'damage' | 'expiry' | 'manual_add' | 'manual_deduct' | 'return';
  quantityDelta: number; // positive = add, negative = deduct
  reason: string;
  costImpact: number;
  performedBy: mongoose.Types.ObjectId;
  createdAt: Date;
}

const StockAdjustmentSchema = new Schema<IStockAdjustment>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    type: {
      type: String,
      enum: ['receive', 'sale', 'wastage', 'damage', 'expiry', 'manual_add', 'manual_deduct', 'return'],
      required: true,
      index: true,
    },
    quantityDelta: { type: Number, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 300 },
    costImpact: { type: Number, default: 0 },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

StockAdjustmentSchema.index({ type: 1, createdAt: -1 });
StockAdjustmentSchema.index({ productId: 1, createdAt: -1 });

export const StockAdjustment = mongoose.model<IStockAdjustment>('StockAdjustment', StockAdjustmentSchema);
