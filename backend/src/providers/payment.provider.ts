import crypto from 'crypto';
import { env } from '../config/env';
import { hmacSha256, timingSafeEqualHex } from '../utils/crypto';

export interface CreatePaymentOrderInput {
  orderNumber: string;
  amountInr: number;
  customerPhone?: string;
  customerEmail?: string;
}

export interface PaymentOrderResult {
  provider: 'mock' | 'razorpay' | 'cashfree';
  providerOrderId: string;
  amountPaise: number;
  currency: string;
  clientKeyId?: string;
}

export async function createPaymentOrder(input: CreatePaymentOrderInput): Promise<PaymentOrderResult> {
  const amountPaise = Math.round(input.amountInr * 100);

  if (env.PAYMENT_PROVIDER === 'razorpay') {
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        receipt: input.orderNumber,
      }),
    });
    if (!res.ok) {
      throw new Error(`Razorpay order creation failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { id: string };
    return {
      provider: 'razorpay',
      providerOrderId: data.id,
      amountPaise,
      currency: 'INR',
      clientKeyId: env.RAZORPAY_KEY_ID,
    };
  }

  if (env.PAYMENT_PROVIDER === 'cashfree') {
    const res = await fetch('https://api.cashfree.com/pg/orders', {
      method: 'POST',
      headers: {
        'x-client-id': env.CASHFREE_APP_ID ?? '',
        'x-client-secret': env.CASHFREE_SECRET_KEY ?? '',
        'x-api-version': '2023-08-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        order_id: input.orderNumber,
        order_amount: Number(input.amountInr.toFixed(2)),
        order_currency: 'INR',
        customer_details: {
          customer_id: input.orderNumber,
          customer_phone: input.customerPhone ?? '9999999999',
          customer_email: input.customerEmail ?? 'customer@farmfresh.local',
        },
      }),
    });
    if (!res.ok) {
      throw new Error(`Cashfree order creation failed with HTTP ${res.status}`);
    }
    const data = (await res.json()) as { order_id: string };
    return { provider: 'cashfree', providerOrderId: data.order_id, amountPaise, currency: 'INR' };
  }

  return {
    provider: 'mock',
    providerOrderId: `mock_ord_${crypto.randomBytes(6).toString('hex')}`,
    amountPaise,
    currency: 'INR',
    clientKeyId: 'mock_key_id',
  };
}

export function verifyPaymentSignature(params: {
  provider: 'mock' | 'razorpay' | 'cashfree';
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}): boolean {
  if (params.provider === 'razorpay') {
    if (!env.RAZORPAY_KEY_SECRET) return false;
    const expected = hmacSha256(`${params.providerOrderId}|${params.providerPaymentId}`, env.RAZORPAY_KEY_SECRET);
    return timingSafeEqualHex(expected, params.signature);
  }
  if (params.provider === 'mock') {
    const expected = hmacSha256(`${params.providerOrderId}|${params.providerPaymentId}`, env.JWT_ACCESS_SECRET);
    return timingSafeEqualHex(expected, params.signature) || (env.NODE_ENV !== 'production' && params.signature === 'mock_verified');
  }
  return false;
}

export function verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  if (!signatureHeader) return false;
  if (env.PAYMENT_PROVIDER === 'razorpay' && env.RAZORPAY_WEBHOOK_SECRET) {
    const expected = hmacSha256(rawBody.toString('utf8'), env.RAZORPAY_WEBHOOK_SECRET);
    return timingSafeEqualHex(expected, signatureHeader);
  }
  if (env.PAYMENT_PROVIDER === 'cashfree' && env.CASHFREE_WEBHOOK_SECRET) {
    const expected = crypto
      .createHmac('sha256', env.CASHFREE_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('base64');
    return timingSafeEqualHex(expected, signatureHeader);
  }
  if (env.PAYMENT_PROVIDER === 'mock' && env.NODE_ENV !== 'production') {
    const expected = hmacSha256(rawBody.toString('utf8'), env.JWT_ACCESS_SECRET);
    return timingSafeEqualHex(expected, signatureHeader);
  }
  return false;
}

export async function initiateRefund(params: {
  provider: 'mock' | 'razorpay' | 'cashfree' | 'cod';
  providerPaymentId?: string;
  amountInr: number;
  reason: string;
}): Promise<{ refundId: string; status: string }> {
  if (params.provider === 'cod') {
    return { refundId: `cod_ref_${Date.now()}`, status: 'not_applicable_cod' };
  }
  if (params.provider === 'razorpay' && params.providerPaymentId) {
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(params.providerPaymentId)}/refund`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: Math.round(params.amountInr * 100), notes: { reason: params.reason } }),
    });
    if (!res.ok) throw new Error(`Razorpay refund failed with HTTP ${res.status}`);
    const data = (await res.json()) as { id: string; status: string };
    return { refundId: data.id, status: data.status };
  }
  return { refundId: `mock_ref_${crypto.randomBytes(5).toString('hex')}`, status: 'processed' };
}
