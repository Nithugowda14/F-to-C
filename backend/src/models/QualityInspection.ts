import mongoose, { Schema, Document } from 'mongoose';

export interface IQualityInspection extends Document {
  procurementId: mongoose.Types.ObjectId;
  productId: mongoose.Types.ObjectId;
  batchId?: mongoose.Types.ObjectId;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  wastageReason?: string;
  grade: 'A' | 'B' | 'C' | 'Rejected';
  freshnessScore: number; // 1-10
  temperatureC?: number;
  inspectionNotes?: string;
  inspectedBy: mongoose.Types.ObjectId;
  inspectedAt: Date;
}

const QualityInspectionSchema = new Schema<IQualityInspection>(
  {
    procurementId: { type: Schema.Types.ObjectId, ref: 'Procurement', required: true, index: true },
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
    batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
    receivedQty: { type: Number, required: true, min: 0 },
    acceptedQty: { type: Number, required: true, min: 0 },
    rejectedQty: { type: Number, required: true, min: 0 },
    wastageReason: { type: String, trim: true, maxlength: 300 },
    grade: { type: String, enum: ['A', 'B', 'C', 'Rejected'], default: 'A' },
    freshnessScore: { type: Number, required: true, min: 1, max: 10 },
    temperatureC: { type: Number },
    inspectionNotes: { type: String, maxlength: 600 },
    inspectedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    inspectedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true },
);

export const QualityInspection = mongoose.model<IQualityInspection>('QualityInspection', QualityInspectionSchema);
