import mongoose, { Schema, Document } from 'mongoose';

export interface ISupportTicket extends Document {
  ticketNumber: string;
  customerId: mongoose.Types.ObjectId;
  orderId?: mongoose.Types.ObjectId;
  category: 'delivery' | 'quality' | 'payment' | 'missing_item' | 'account' | 'other';
  subject: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  assignedTo?: mongoose.Types.ObjectId;
  messages: Array<{
    senderId: mongoose.Types.ObjectId;
    senderRole: string;
    body: string;
    at: Date;
  }>;
  resolutionNotes?: string;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SupportTicketSchema = new Schema<ISupportTicket>(
  {
    ticketNumber: { type: String, required: true, unique: true, uppercase: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    category: {
      type: String,
      enum: ['delivery', 'quality', 'payment', 'missing_item', 'account', 'other'],
      default: 'other',
    },
    subject: { type: String, required: true, trim: true, maxlength: 160 },
    priority: { type: String, enum: ['low', 'medium', 'high', 'urgent'], default: 'medium' },
    status: { type: String, enum: ['open', 'in_progress', 'resolved', 'closed'], default: 'open', index: true },
    assignedTo: { type: Schema.Types.ObjectId, ref: 'User' },
    messages: {
      type: [
        {
          senderId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          senderRole: { type: String, required: true },
          body: { type: String, required: true, maxlength: 1500 },
          at: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    resolutionNotes: { type: String, maxlength: 600 },
    resolvedAt: { type: Date },
  },
  { timestamps: true },
);

SupportTicketSchema.index({ status: 1, priority: -1, createdAt: -1 });

export const SupportTicket = mongoose.model<ISupportTicket>('SupportTicket', SupportTicketSchema);
