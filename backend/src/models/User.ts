import mongoose, { Schema, Document } from 'mongoose';
import { ROLES, UserRole } from '../types/auth';

export interface IAddress {
  _id?: mongoose.Types.ObjectId;
  label: string;
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string;
  landmark?: string;
  city: string;
  state: string;
  pincode: string;
  location?: { lat: number; lng: number };
  isDefault: boolean;
}

export interface IUser extends Document {
  phone?: string;
  email?: string;
  passwordHash?: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  isDeleted: boolean;
  deletedAt?: Date;
  addresses: IAddress[];
  preferences: {
    language: string;
    preferredSlotId?: string;
    allowSmsNotifications: boolean;
    allowPushNotifications: boolean;
    allowWhatsAppUpdates: boolean;
    ecoPackaging: boolean;
  };
  fcmTokens: string[];
  consent: {
    privacyAcceptedAt?: Date;
    marketingOptIn: boolean;
  };
  riderMeta?: {
    vehicleNumber?: string;
    zone?: string;
    availability: 'online' | 'offline' | 'busy';
    activeOrdersCount: number;
  };
  lastLoginAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const AddressSchema = new Schema<IAddress>(
  {
    label: { type: String, required: true, trim: true, maxlength: 40 },
    recipientName: { type: String, required: true, trim: true, maxlength: 80 },
    phone: { type: String, required: true, trim: true, maxlength: 20 },
    line1: { type: String, required: true, trim: true, maxlength: 200 },
    line2: { type: String, trim: true, maxlength: 200 },
    landmark: { type: String, trim: true, maxlength: 120 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    state: { type: String, required: true, trim: true, maxlength: 80 },
    pincode: { type: String, required: true, trim: true, maxlength: 12 },
    location: {
      lat: { type: Number, min: -90, max: 90 },
      lng: { type: Number, min: -180, max: 180 },
    },
    isDefault: { type: Boolean, default: false },
  },
  { _id: true },
);

const UserSchema = new Schema<IUser>(
  {
    phone: { type: String, trim: true, unique: true, sparse: true, index: true },
    email: { type: String, trim: true, lowercase: true, unique: true, sparse: true, index: true },
    passwordHash: { type: String, select: false },
    name: { type: String, required: true, trim: true, maxlength: 120, default: 'Customer' },
    role: { type: String, enum: ROLES, default: 'customer', index: true },
    isActive: { type: Boolean, default: true, index: true },
    isDeleted: { type: Boolean, default: false, index: true },
    deletedAt: { type: Date },
    addresses: { type: [AddressSchema], default: [] },
    preferences: {
      language: { type: String, default: 'en' },
      preferredSlotId: { type: String },
      allowSmsNotifications: { type: Boolean, default: true },
      allowPushNotifications: { type: Boolean, default: true },
      allowWhatsAppUpdates: { type: Boolean, default: false },
      ecoPackaging: { type: Boolean, default: true },
    },
    fcmTokens: { type: [String], default: [] },
    consent: {
      privacyAcceptedAt: { type: Date },
      marketingOptIn: { type: Boolean, default: false },
    },
    riderMeta: {
      vehicleNumber: { type: String, trim: true },
      zone: { type: String, trim: true },
      availability: { type: String, enum: ['online', 'offline', 'busy'], default: 'offline' },
      activeOrdersCount: { type: Number, default: 0, min: 0 },
    },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

UserSchema.index({ role: 1, isActive: 1, createdAt: -1 });
UserSchema.index({ role: 1, 'riderMeta.availability': 1 });
UserSchema.index({ name: 'text', phone: 'text', email: 'text' });

export const User = mongoose.model<IUser>('User', UserSchema);
