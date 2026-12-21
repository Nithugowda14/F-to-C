import mongoose, { Schema, Document } from 'mongoose';

export interface IBanner extends Document {
  title: string;
  subtitle?: string;
  imageUrl: string;
  ctaText?: string;
  targetType: 'category' | 'product' | 'coupon' | 'url';
  targetValue?: string;
  sortOrder: number;
  startsAt?: Date;
  endsAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const BannerSchema = new Schema<IBanner>(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    subtitle: { type: String, trim: true, maxlength: 220 },
    imageUrl: { type: String, required: true, trim: true, maxlength: 500 },
    ctaText: { type: String, trim: true, maxlength: 40 },
    targetType: { type: String, enum: ['category', 'product', 'coupon', 'url'], default: 'category' },
    targetValue: { type: String, trim: true, maxlength: 300 },
    sortOrder: { type: Number, default: 0 },
    startsAt: { type: Date },
    endsAt: { type: Date },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
);

BannerSchema.index({ isActive: 1, sortOrder: 1 });

export const Banner = mongoose.model<IBanner>('Banner', BannerSchema);
