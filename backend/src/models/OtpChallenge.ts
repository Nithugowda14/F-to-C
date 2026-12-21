import mongoose, { Schema, Document } from 'mongoose';

export interface IOtpChallenge extends Document {
  phone: string;
  otpHash: string;
  attempts: number;
  maxAttempts: number;
  consumedAt?: Date;
  expiresAt: Date;
  ip?: string;
  createdAt: Date;
}

const OtpChallengeSchema = new Schema<IOtpChallenge>(
  {
    phone: { type: String, required: true, index: true },
    otpHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    consumedAt: { type: Date },
    expiresAt: { type: Date, required: true },
    ip: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

OtpChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
OtpChallengeSchema.index({ phone: 1, createdAt: -1 });

export const OtpChallenge = mongoose.model<IOtpChallenge>('OtpChallenge', OtpChallengeSchema);
