import mongoose, { Schema, Document } from 'mongoose';

export interface IProcurementItem {
  productId: mongoose.Types.ObjectId;
  productName: string;
  unit: string;
  orderedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  purchasePricePerUnit: number;
  lineTotal: number;
}

export interface IProcurement extends Document {
  purchaseOrderNumber: string;
  farmerId: mongoose.Types.ObjectId;
  items: IProcurementItem[];
  harvestDate: Date;
  procurementDate: Date;
  expectedArrivalDate?: Date;
  status: 'ordered' | 'in_transit' | 'arrived' | 'inspecting' | 'received' | 'partially_received' | 'cancelled';
  totalEstimatedCost: number;
  totalPayableCost: number;
  paymentStatus: 'pending' | 'partial' | 'paid';
  paidAmount: number;
  paymentReference?: string;
  paidAt?: Date;
  transportNotes?: string;
  createdBy: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const ProcurementItemSchema = new Schema<IProcurementItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, required: true },
    unit: { type: String, required: true },
    orderedQty: { type: Number, required: true, min: 0.1 },
    receivedQty: { type: Number, default: 0, min: 0 },
    acceptedQty: { type: Number, default: 0, min: 0 },
    rejectedQty: { type: Number, default: 0, min: 0 },
    purchasePricePerUnit: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const ProcurementSchema = new Schema<IProcurement>(
  {
    purchaseOrderNumber: { type: String, required: true, unique: true, uppercase: true, index: true },
    farmerId: { type: Schema.Types.ObjectId, ref: 'Farmer', required: true, index: true },
    items: { type: [ProcurementItemSchema], required: true, validate: (v: IProcurementItem[]) => v.length > 0 },
    harvestDate: { type: Date, required: true },
    procurementDate: { type: Date, required: true, index: true },
    expectedArrivalDate: { type: Date },
    status: {
      type: String,
      enum: ['ordered', 'in_transit', 'arrived', 'inspecting', 'received', 'partially_received', 'cancelled'],
      default: 'ordered',
      index: true,
    },
    totalEstimatedCost: { type: Number, required: true, min: 0 },
    totalPayableCost: { type: Number, default: 0, min: 0 },
    paymentStatus: { type: String, enum: ['pending', 'partial', 'paid'], default: 'pending', index: true },
    paidAmount: { type: Number, default: 0, min: 0 },
    paymentReference: { type: String, trim: true },
    paidAt: { type: Date },
    transportNotes: { type: String, maxlength: 500 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

ProcurementSchema.index({ farmerId: 1, procurementDate: -1 });
ProcurementSchema.index({ status: 1, paymentStatus: 1 });

export const Procurement = mongoose.model<IProcurement>('Procurement', ProcurementSchema);
