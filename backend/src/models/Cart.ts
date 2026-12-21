import mongoose, { Schema, Document } from 'mongoose';

export interface ICartItem {
  productId: mongoose.Types.ObjectId;
  quantity: number;
}

export interface ICart extends Document {
  userId: mongoose.Types.ObjectId;
  items: ICartItem[];
  couponCode?: string;
  deliverySlotId?: mongoose.Types.ObjectId;
  deliveryAddressId?: string;
  updatedAt: Date;
  createdAt: Date;
}

const CartItemSchema = new Schema<ICartItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    quantity: { type: Number, required: true, min: 0.1 },
  },
  { _id: false },
);

const CartSchema = new Schema<ICart>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    items: { type: [CartItemSchema], default: [] },
    couponCode: { type: String, trim: true, uppercase: true },
    deliverySlotId: { type: Schema.Types.ObjectId, ref: 'DeliverySlot' },
    deliveryAddressId: { type: String },
  },
  { timestamps: true },
);

export const Cart = mongoose.model<ICart>('Cart', CartSchema);
