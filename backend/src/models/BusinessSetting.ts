import mongoose, { Schema, Document } from 'mongoose';

export interface IBusinessSetting extends Document {
  key: 'global';
  businessName: string;
  supportPhone: string;
  supportEmail: string;
  currency: string;
  codEnabled: boolean;
  codMaxOrderAmount: number;
  onlinePaymentEnabled: boolean;
  deliveryFee: number;
  freeDeliveryThreshold: number;
  minOrderAmount: number;
  cancellationWindowMinutes: number;
  serviceablePincodes: string[]; // empty = all pincodes accepted
  gstNumber?: string;
  notifications: {
    smsOrderUpdates: boolean;
    pushOrderUpdates: boolean;
    lowStockAlertEnabled: boolean;
    expiryAlertHours: number;
  };
  updatedBy?: mongoose.Types.ObjectId;
  updatedAt: Date;
}

const BusinessSettingSchema = new Schema<IBusinessSetting>(
  {
    key: { type: String, enum: ['global'], unique: true, default: 'global' },
    businessName: { type: String, default: 'FarmFresh Direct' },
    supportPhone: { type: String, default: '+91 6376500280' },
    supportEmail: { type: String, default: 'support@xtromate.com' },
    currency: { type: String, default: 'INR' },
    codEnabled: { type: Boolean, default: true },
    codMaxOrderAmount: { type: Number, default: 2000, min: 0 },
    onlinePaymentEnabled: { type: Boolean, default: true },
    deliveryFee: { type: Number, default: 29, min: 0 },
    freeDeliveryThreshold: { type: Number, default: 299, min: 0 },
    minOrderAmount: { type: Number, default: 99, min: 0 },
    cancellationWindowMinutes: { type: Number, default: 30, min: 0 },
    serviceablePincodes: { type: [String], default: [] },
    gstNumber: { type: String, trim: true },
    notifications: {
      smsOrderUpdates: { type: Boolean, default: true },
      pushOrderUpdates: { type: Boolean, default: true },
      lowStockAlertEnabled: { type: Boolean, default: true },
      expiryAlertHours: { type: Number, default: 24 },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export const BusinessSetting = mongoose.model<IBusinessSetting>('BusinessSetting', BusinessSettingSchema);
