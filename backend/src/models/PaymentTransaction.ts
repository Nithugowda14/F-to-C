import mongoose, { Schema, Document } from 'mongoose';

export interface IPaymentTransaction extends Document {
  orderId?: mongoose.Types.ObjectId;
  orderNumber: string;
  customerId?: mongoose.Types.ObjectId;
  provider: 'paypal' | 'razorpay' | 'cashfree' | 'cod' | 'mock';
  providerOrderId?: string;
  providerTransactionId?: string;
  idempotencyKey?: string;
  amount: number;
  currency: string;
  status: 'created' | 'approved' | 'completed' | 'cancelled' | 'failed' | 'refund_pending' | 'refunded';
  mode: 'sandbox' | 'live' | 'sandbox_local_sim';
  payerEmail?: string;
  refundId?: string;
  refundAmount?: number;
  refundReason?: string;
  refundedAt?: Date;
  failureReason?: string;
  webhookEvents: Array<{ eventType: string; receivedAt: Date; verified: boolean }>;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentTransactionSchema = new Schema<IPaymentTransaction>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', index: true },
    orderNumber: { type: String, required: true, uppercase: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    provider: { type: String, enum: ['paypal', 'razorpay', 'cashfree', 'cod', 'mock'], required: true, index: true },
    providerOrderId: { type: String, index: true },
    providerTransactionId: { type: String, index: true },
    idempotencyKey: { type: String, unique: true, sparse: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, uppercase: true, default: 'USD' },
    status: {
      type: String,
      enum: ['created', 'approved', 'completed', 'cancelled', 'failed', 'refund_pending', 'refunded'],
      default: 'created',
      index: true,
    },
    mode: { type: String, enum: ['sandbox', 'live', 'sandbox_local_sim'], default: 'sandbox' },
    payerEmail: { type: String, trim: true },
    refundId: { type: String },
    refundAmount: { type: Number },
    refundReason: { type: String, maxlength: 300 },
    refundedAt: { type: Date },
    failureReason: { type: String, maxlength: 400 },
    webhookEvents: {
      type: [
        {
          eventType: { type: String, required: true },
          receivedAt: { type: Date, default: Date.now },
          verified: { type: Boolean, default: false },
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);

PaymentTransactionSchema.index({ provider: 1, createdAt: -1 });
PaymentTransactionSchema.index({ status: 1, createdAt: -1 });

export const PaymentTransaction = mongoose.model<IPaymentTransaction>('PaymentTransaction', PaymentTransactionSchema);
