import mongoose, { Schema, Document } from 'mongoose';

export interface ICategory extends Document {
  name: string;
  slug: string;
  description?: string;
  parentId?: mongoose.Types.ObjectId | null;
  imageUrl?: string;
  imageStatus: 'verified' | 'needs_review';
  imageAttribution?: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CategorySchema = new Schema<ICategory>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    slug: { type: String, required: true, trim: true, lowercase: true, unique: true, index: true },
    description: { type: String, trim: true, maxlength: 300 },
    parentId: { type: Schema.Types.ObjectId, ref: 'Category', default: null },
    imageUrl: { type: String, trim: true, maxlength: 1000 },
    imageStatus: { type: String, enum: ['verified', 'needs_review'], default: 'needs_review' },
    imageAttribution: { type: String, trim: true, maxlength: 300 },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true, index: true },
  },
  { timestamps: true },
);

CategorySchema.index({ isActive: 1, sortOrder: 1 });
CategorySchema.index({ parentId: 1 });

export const Category = mongoose.model<ICategory>('Category', CategorySchema);
