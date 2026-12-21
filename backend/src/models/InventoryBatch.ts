import mongoose, { Schema, Document } from 'mongoose';

export interface IInventoryBatch extends Document {
  batchCode: string;
  productId: mongoose.Types.ObjectId;
  procurementId?: mongoose.Types.ObjectId;
  farmerId?: mongoose.Types.ObjectId;
  initialQty: number;
  remainingQty: number;
  unitCost: number;
  harvestDate?: Date;
  receivedAt: Date;
  expiresAt: Date;
  grade: 'A' | 'B' | 'C';
  status: 'active' | 'depleted' | 'expired' | 'quarantined';
  createdAt: Date;
  updatedAt: Date;
}

const InventoryBatchSchema = new Schema<IInventoryBatch>(
  {
    batchCode: { type: String, required: true, unique: true, uppercase: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    procurementId: { type: Schema.Types.ObjectId, ref: 'Procurement' },
    farmerId: { type: Schema.Types.ObjectId, ref: 'Farmer' },
    initialQty: { type: Number, required: true, min: 0 },
    remainingQty: { type: Number, required: true, min: 0 },
    unitCost: { type: Number, required: true, min: 0 },
    harvestDate: { type: Date },
    receivedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, index: true },
    grade: { type: String, enum: ['A', 'B', 'C'], default: 'A' },
    status: { type: String, enum: ['active', 'depleted', 'expired', 'quarantined'], default: 'active', index: true },
  },
  { timestamps: true },
);

// Crucial FEFO index: pick earliest-expiring active batch first
InventoryBatchSchema.index({ productId: 1, status: 1, expiresAt: 1 });

export const InventoryBatch = mongoose.model<IInventoryBatch>('InventoryBatch', InventoryBatchSchema);
