import mongoose, { Schema, Document } from 'mongoose';

export const ORDER_STATUSES = [
  'pending_payment',
  'confirmed',
  'picking',
  'packed',
  'ready_for_delivery',
  'assigned',
  'accepted',
  'picked_up',
  'out_for_delivery',
  'delivered',
  'failed_delivery',
  'cancelled',
  'refunded',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface IOrderBatchAllocation {
  batchId: mongoose.Types.ObjectId;
  batchCode: string;
  qty: number;
}

export interface IOrderItem {
  productId: mongoose.Types.ObjectId;
  sku: string;
  name: string;
  unit: string;
  imageUrl?: string;
  quantity: number;
  unitPrice: number;
  taxPercent: number;
  taxAmount: number;
  lineSubtotal: number;
  pickedQty?: number;
  packedVerified?: boolean;
  batchAllocations: IOrderBatchAllocation[];
}

export interface IOrder extends Document {
  orderNumber: string;
  invoiceNumber: string;
  customerId: mongoose.Types.ObjectId;
  idempotencyKey?: string;
  items: IOrderItem[];
  pricing: {
    subtotal: number;
    discount: number;
    couponCode?: string;
    deliveryFee: number;
    taxTotal: number;
    grandTotal: number;
  };
  deliveryAddress: {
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
  };
  deliverySlot: {
    slotId: mongoose.Types.ObjectId;
    label: string;
    date: string; // YYYY-MM-DD
    startTime: string;
    endTime: string;
  };
  payment: {
    method: 'online' | 'cod';
    status: 'pending' | 'authorized' | 'paid' | 'failed' | 'refund_pending' | 'refunded';
    provider: 'mock' | 'razorpay' | 'cashfree' | 'cod';
    providerOrderId?: string;
    providerPaymentId?: string;
    paidAt?: Date;
    refundId?: string;
    refundAmount?: number;
    refundReason?: string;
    refundedAt?: Date;
  };
  fulfillment: {
    pickerId?: mongoose.Types.ObjectId;
    packerId?: mongoose.Types.ObjectId;
    pickingStartedAt?: Date;
    packedAt?: Date;
    verifiedAt?: Date;
    bagCount?: number;
    notes?: string;
  };
  delivery: {
    riderId?: mongoose.Types.ObjectId;
    riderName?: string;
    riderPhone?: string;
    assignedAt?: Date;
    outForDeliveryAt?: Date;
    deliveredAt?: Date;
    failedAt?: Date;
    failureReason?: string;
    proofNote?: string;
    attempts: number;
  };
  status: OrderStatus;
  statusHistory: Array<{
    status: OrderStatus;
    note?: string;
    actorId?: mongoose.Types.ObjectId;
    at: Date;
  }>;
  cancellationReason?: string;
  cancelledAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OrderItemSchema = new Schema<IOrderItem>(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    sku: { type: String, required: true },
    name: { type: String, required: true },
    unit: { type: String, required: true },
    imageUrl: { type: String },
    quantity: { type: Number, required: true, min: 0.1 },
    unitPrice: { type: Number, required: true, min: 0 },
    taxPercent: { type: Number, default: 0 },
    taxAmount: { type: Number, default: 0 },
    lineSubtotal: { type: Number, required: true, min: 0 },
    pickedQty: { type: Number, default: 0 },
    packedVerified: { type: Boolean, default: false },
    batchAllocations: {
      type: [
        {
          batchId: { type: Schema.Types.ObjectId, ref: 'InventoryBatch' },
          batchCode: { type: String },
          qty: { type: Number },
        },
      ],
      default: [],
    },
  },
  { _id: false },
);

const OrderSchema = new Schema<IOrder>(
  {
    orderNumber: { type: String, required: true, unique: true, uppercase: true, index: true },
    invoiceNumber: { type: String, required: true, unique: true, uppercase: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    items: { type: [OrderItemSchema], required: true },
    pricing: {
      subtotal: { type: Number, required: true, min: 0 },
      discount: { type: Number, default: 0, min: 0 },
      couponCode: { type: String },
      deliveryFee: { type: Number, default: 0, min: 0 },
      taxTotal: { type: Number, default: 0, min: 0 },
      grandTotal: { type: Number, required: true, min: 0 },
    },
    deliveryAddress: {
      label: { type: String, required: true },
      recipientName: { type: String, required: true },
      phone: { type: String, required: true },
      line1: { type: String, required: true },
      line2: { type: String },
      landmark: { type: String },
      city: { type: String, required: true },
      state: { type: String, required: true },
      pincode: { type: String, required: true, index: true },
      location: { lat: Number, lng: Number },
    },
    deliverySlot: {
      slotId: { type: Schema.Types.ObjectId, ref: 'DeliverySlot', required: true },
      label: { type: String, required: true },
      date: { type: String, required: true, index: true },
      startTime: { type: String, required: true },
      endTime: { type: String, required: true },
    },
    payment: {
      method: { type: String, enum: ['online', 'cod'], required: true },
      status: {
        type: String,
        enum: ['pending', 'authorized', 'paid', 'failed', 'refund_pending', 'refunded'],
        default: 'pending',
        index: true,
      },
      provider: { type: String, enum: ['mock', 'razorpay', 'cashfree', 'cod'], required: true },
      providerOrderId: { type: String, index: true },
      providerPaymentId: { type: String },
      paidAt: { type: Date },
      refundId: { type: String },
      refundAmount: { type: Number },
      refundReason: { type: String },
      refundedAt: { type: Date },
    },
    fulfillment: {
      pickerId: { type: Schema.Types.ObjectId, ref: 'User' },
      packerId: { type: Schema.Types.ObjectId, ref: 'User' },
      pickingStartedAt: { type: Date },
      packedAt: { type: Date },
      verifiedAt: { type: Date },
      bagCount: { type: Number },
      notes: { type: String, maxlength: 400 },
    },
    delivery: {
      riderId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
      riderName: { type: String },
      riderPhone: { type: String },
      assignedAt: { type: Date },
      outForDeliveryAt: { type: Date },
      deliveredAt: { type: Date },
      failedAt: { type: Date },
      failureReason: { type: String, maxlength: 300 },
      proofNote: { type: String, maxlength: 300 },
      attempts: { type: Number, default: 0 },
    },
    status: { type: String, enum: ORDER_STATUSES, default: 'pending_payment', index: true },
    statusHistory: {
      type: [
        {
          status: { type: String, enum: ORDER_STATUSES, required: true },
          note: { type: String },
          actorId: { type: Schema.Types.ObjectId, ref: 'User' },
          at: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    cancellationReason: { type: String, maxlength: 300 },
    cancelledAt: { type: Date },
  },
  { timestamps: true },
);

// High-scale compound indexes for 10M users
OrderSchema.index({ customerId: 1, createdAt: -1 });
OrderSchema.index({ status: 1, 'deliverySlot.date': 1, createdAt: 1 });
OrderSchema.index({ 'deliverySlot.slotId': 1, 'deliverySlot.date': 1, status: 1 });
OrderSchema.index({ 'delivery.riderId': 1, status: 1 });
OrderSchema.index({ createdAt: -1, status: 1 });

export const Order = mongoose.model<IOrder>('Order', OrderSchema);
