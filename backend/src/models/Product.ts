import mongoose, { Schema, Document } from 'mongoose';

export interface IProductVariant {
  label: string;
  multiplier: number;
}

export interface IProduct extends Document {
  sku: string;
  name: string;
  kannadaName?: string;
  slug: string;
  categoryId: mongoose.Types.ObjectId;
  description?: string;
  unit: 'kg' | 'g' | 'bunch' | 'piece' | 'pack';
  unitStep: number;
  variants: IProductVariant[];
  minOrderQty: number;
  maxOrderQty: number;
  purchasePrice: number;
  mrp: number;
  sellingPrice: number;
  taxPercent: number;
  availableStock: number;
  reservedStock: number;
  lowStockThreshold: number;
  images: string[];
  imageStatus: 'verified' | 'needs_review';
  imageAttribution?: string;
  tags: string[];
  originFarm?: string;
  subcategory?: string;
  isOrganic: boolean;
  isSeasonal: boolean;
  isReadyToCook: boolean;
  prepFlags: string[];
  packageWeight?: string;
  storageInstructions?: string;
  prepDate?: string;
  useByDate?: string;
  isBestSeller: boolean;
  isFeatured: boolean;
  isActive: boolean;
  shelfLifeDays: number;
  createdAt: Date;
  updatedAt: Date;
}

const ProductVariantSchema = new Schema<IProductVariant>(
  {
    label: { type: String, required: true, trim: true, maxlength: 40 },
    multiplier: { type: Number, required: true, min: 0.05 },
  },
  { _id: false },
);

const ProductSchema = new Schema<IProduct>(
  {
    sku: { type: String, required: true, unique: true, uppercase: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    kannadaName: { type: String, trim: true, maxlength: 140, index: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    description: { type: String, trim: true, maxlength: 1000 },
    unit: { type: String, enum: ['kg', 'g', 'bunch', 'piece', 'pack'], default: 'kg' },
    unitStep: { type: Number, default: 0.5, min: 0.1 },
    variants: { type: [ProductVariantSchema], default: [] },
    minOrderQty: { type: Number, default: 0.25, min: 0.1 },
    maxOrderQty: { type: Number, default: 20, min: 0.5 },
    purchasePrice: { type: Number, required: true, min: 0 },
    mrp: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    taxPercent: { type: Number, default: 0, min: 0, max: 28 },
    availableStock: { type: Number, default: 0, min: 0 },
    reservedStock: { type: Number, default: 0, min: 0 },
    lowStockThreshold: { type: Number, default: 10, min: 0 },
    images: { type: [String], default: [] },
    imageStatus: { type: String, enum: ['verified', 'needs_review'], default: 'needs_review', index: true },
    imageAttribution: { type: String, trim: true, maxlength: 300 },
    tags: { type: [String], default: [] },
    originFarm: { type: String, trim: true, maxlength: 140 },
    subcategory: { type: String, trim: true, maxlength: 80 },
    isOrganic: { type: Boolean, default: false, index: true },
    isSeasonal: { type: Boolean, default: false, index: true },
    isReadyToCook: { type: Boolean, default: false, index: true },
    prepFlags: { type: [String], default: [] },
    packageWeight: { type: String, trim: true, maxlength: 40 },
    storageInstructions: { type: String, trim: true, maxlength: 240 },
    prepDate: { type: String, trim: true, maxlength: 20 },
    useByDate: { type: String, trim: true, maxlength: 20 },
    isBestSeller: { type: Boolean, default: false, index: true },
    isFeatured: { type: Boolean, default: false, index: true },
    isActive: { type: Boolean, default: true, index: true },
    shelfLifeDays: { type: Number, default: 4, min: 1 },
  },
  { timestamps: true },
);

ProductSchema.index({ isActive: 1, categoryId: 1, sellingPrice: 1 });
ProductSchema.index({ isActive: 1, isFeatured: 1 });
ProductSchema.index({ isActive: 1, isBestSeller: 1 });
ProductSchema.index({ isActive: 1, isSeasonal: 1 });
ProductSchema.index({ availableStock: 1, lowStockThreshold: 1 });
ProductSchema.index({ name: 'text', kannadaName: 'text', description: 'text', tags: 'text', sku: 'text' });

export const Product = mongoose.model<IProduct>('Product', ProductSchema);
