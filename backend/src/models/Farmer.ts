import mongoose, { Schema, Document } from 'mongoose';

export interface IFarmer extends Document {
  farmerCode: string;
  name: string;
  phone: string;
  email?: string;
  farmName: string;
  location: {
    village: string;
    district: string;
    state: string;
    pincode: string;
    coordinates?: { lat: number; lng: number };
  };
  farmSizeAcres?: number;
  cropsAvailable: string[];
  paymentDetails: {
    accountHolderName?: string;
    bankName?: string;
    ifscCode?: string;
    accountNumberEncrypted?: string;
    accountNumberMasked?: string;
    upiIdEncrypted?: string;
    upiIdMasked?: string;
  };
  status: 'active' | 'inactive' | 'pending_verification' | 'suspended';
  rating: number;
  totalProcurements: number;
  totalPaidAmount: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const FarmerSchema = new Schema<IFarmer>(
  {
    farmerCode: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    phone: { type: String, required: true, unique: true, trim: true, index: true },
    email: { type: String, trim: true, lowercase: true },
    farmName: { type: String, required: true, trim: true, maxlength: 140 },
    location: {
      village: { type: String, required: true, trim: true },
      district: { type: String, required: true, trim: true, index: true },
      state: { type: String, required: true, trim: true },
      pincode: { type: String, required: true, trim: true },
      coordinates: {
        lat: { type: Number },
        lng: { type: Number },
      },
    },
    farmSizeAcres: { type: Number, min: 0 },
    cropsAvailable: { type: [String], default: [] },
    paymentDetails: {
      accountHolderName: { type: String, trim: true },
      bankName: { type: String, trim: true },
      ifscCode: { type: String, trim: true, uppercase: true },
      accountNumberEncrypted: { type: String, select: false },
      accountNumberMasked: { type: String },
      upiIdEncrypted: { type: String, select: false },
      upiIdMasked: { type: String },
    },
    status: {
      type: String,
      enum: ['active', 'inactive', 'pending_verification', 'suspended'],
      default: 'active',
      index: true,
    },
    rating: { type: Number, default: 4.5, min: 0, max: 5 },
    totalProcurements: { type: Number, default: 0 },
    totalPaidAmount: { type: Number, default: 0 },
    notes: { type: String, maxlength: 500 },
  },
  { timestamps: true },
);

FarmerSchema.index({ status: 1, 'location.district': 1 });
FarmerSchema.index({ name: 'text', farmName: 'text', farmerCode: 'text', cropsAvailable: 'text' });

export const Farmer = mongoose.model<IFarmer>('Farmer', FarmerSchema);
