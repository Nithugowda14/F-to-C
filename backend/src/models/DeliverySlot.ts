import mongoose, { Schema, Document } from 'mongoose';

export interface IDeliverySlot extends Document {
  label: string;
  startTime: string; // "06:00"
  endTime: string; // "09:00"
  maxOrders: number;
  cutoffMinutesBefore: number;
  deliveryFeeOverride?: number;
  activeDays: number[]; // 0=Sun .. 6=Sat
  isActive: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

const DeliverySlotSchema = new Schema<IDeliverySlot>(
  {
    label: { type: String, required: true, trim: true, maxlength: 80 },
    startTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
    endTime: { type: String, required: true, match: /^\d{2}:\d{2}$/ },
    maxOrders: { type: Number, required: true, min: 1, default: 100 },
    cutoffMinutesBefore: { type: Number, default: 60, min: 0 },
    deliveryFeeOverride: { type: Number, min: 0 },
    activeDays: { type: [Number], default: [0, 1, 2, 3, 4, 5, 6] },
    isActive: { type: Boolean, default: true, index: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const DeliverySlot = mongoose.model<IDeliverySlot>('DeliverySlot', DeliverySlotSchema);
