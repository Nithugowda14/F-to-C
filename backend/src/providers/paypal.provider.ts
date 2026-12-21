import crypto from 'crypto';
import { env } from '../config/env';

/**
 * Official PayPal Checkout REST v2 Adapter (OAuth2 + Orders + Capture + Webhook Verify + Refund)
 *
 * INDIA REGULATORY COMPLIANCE NOTE:
 * PayPal India discontinued domestic INR payments and operates strictly under
 * RBI PA-CB-E (Cross-Border Exports) authorization. Use Razorpay/Cashfree or COD
 * for domestic Indian INR transactions. PayPal should only be enabled for eligible
 * cross-border currencies (e.g. USD, EUR, GBP) or sandbox testing.
 */

export interface PayPalOrderResult {
  paypalOrderId: string;
  status: string;
  currency: string;
  amount: string;
  approvalUrl: string;
  mode: 'sandbox' | 'live' | 'sandbox_local_sim';
}

function getPayPalMode(): 'sandbox' | 'live' {
  return process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox';
}

function getPayPalBaseUrl(): string {
  return getPayPalMode() === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
}

export function isPayPalConfigured(): boolean {
  return Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
}

export function isPayPalEligible(currency: string): { eligible: boolean; reason?: string } {
  const cur = currency.toUpperCase();
  const domesticInrAllowed = process.env.PAYPAL_DOMESTIC_INR_ALLOWED === 'true';
  if (cur === 'INR' && !domesticInrAllowed) {
    return {
      eligible: false,
      reason: 'PayPal India supports international cross-border currencies only (not domestic INR). Use Razorpay/Cashfree or Cash on Delivery for domestic INR orders.',
    };
  }
  const supported = ['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'INR'];
  if (!supported.includes(cur)) {
    return { eligible: false, reason: `Currency ${cur} is not supported by this PayPal checkout configuration.` };
  }
  return { eligible: true };
}

async function getAccessToken(): Promise<string> {
  const clientId = process.env.PAYPAL_CLIENT_ID || '';
  const clientSecret = process.env.PAYPAL_CLIENT_SECRET || '';
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const res = await fetch(`${getPayPalBaseUrl()}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) {
    throw new Error(`PayPal OAuth2 authentication failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { access_token: string };
  return data.access_token;
}

export async function createPayPalOrder(params: {
  orderNumber: string;
  amount: number;
  currency: string;
  returnUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}): Promise<PayPalOrderResult> {
  const eligibility = isPayPalEligible(params.currency);
  if (!eligibility.eligible) {
    throw new Error(eligibility.reason);
  }

  const amountStr = params.amount.toFixed(2);
  const currency = params.currency.toUpperCase();

  if (!isPayPalConfigured()) {
    if (getPayPalMode() === 'live') {
      throw new Error('PayPal live credentials are missing on the server.');
    }
    const simId = `PP-SBX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    return {
      paypalOrderId: simId,
      status: 'CREATED',
      currency,
      amount: amountStr,
      approvalUrl: `${params.returnUrl}?token=${encodeURIComponent(simId)}&simulated=true`,
      mode: 'sandbox_local_sim',
    };
  }

  const token = await getAccessToken();
  const res = await fetch(`${getPayPalBaseUrl()}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': params.idempotencyKey,
    },
    body: JSON.stringify({
      intent: 'CAPTURE',
      purchase_units: [
        {
          reference_id: params.orderNumber,
          custom_id: params.orderNumber,
          amount: { currency_code: currency, value: amountStr },
          description: `FarmFresh Direct Order ${params.orderNumber}`,
        },
      ],
      application_context: {
        brand_name: 'FarmFresh Direct',
        user_action: 'PAY_NOW',
        return_url: params.returnUrl,
        cancel_url: params.cancelUrl,
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`PayPal create order failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    id: string;
    status: string;
    links?: Array<{ rel: string; href: string }>;
  };
  const approve = data.links?.find((l) => l.rel === 'approve')?.href ?? params.returnUrl;
  return { paypalOrderId: data.id, status: data.status, currency, amount: amountStr, approvalUrl: approve, mode: getPayPalMode() };
}

export async function capturePayPalOrder(paypalOrderId: string, idempotencyKey: string): Promise<{
  captureId: string;
  status: string;
  payerEmail?: string;
  rawStatus: string;
}> {
  if (!isPayPalConfigured()) {
    if (getPayPalMode() === 'live') throw new Error('PayPal live credentials missing');
    return {
      captureId: `CAP-SBX-${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
      status: 'COMPLETED',
      payerEmail: 'sb-buyer@sandbox.paypal.local',
      rawStatus: 'COMPLETED',
    };
  }

  const token = await getAccessToken();
  const res = await fetch(`${getPayPalBaseUrl()}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': idempotencyKey,
    },
  });
  if (!res.ok) {
    throw new Error(`PayPal capture failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as {
    status: string;
    payer?: { email_address?: string };
    purchase_units?: Array<{ payments?: { captures?: Array<{ id: string; status: string }> } }>;
  };
  const cap = data.purchase_units?.[0]?.payments?.captures?.[0];
  return {
    captureId: cap?.id ?? '',
    status: cap?.status ?? data.status,
    payerEmail: data.payer?.email_address,
    rawStatus: data.status,
  };
}

export async function refundPayPalCapture(params: {
  captureId: string;
  amount: number;
  currency: string;
  note: string;
  idempotencyKey: string;
}): Promise<{ refundId: string; status: string }> {
  if (!isPayPalConfigured()) {
    if (getPayPalMode() === 'live') throw new Error('PayPal live credentials missing');
    return { refundId: `REF-SBX-${crypto.randomBytes(5).toString('hex').toUpperCase()}`, status: 'COMPLETED' };
  }

  const token = await getAccessToken();
  const res = await fetch(`${getPayPalBaseUrl()}/v2/payments/captures/${encodeURIComponent(params.captureId)}/refund`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'PayPal-Request-Id': params.idempotencyKey,
    },
    body: JSON.stringify({
      amount: { currency_code: params.currency.toUpperCase(), value: params.amount.toFixed(2) },
      note_to_payer: params.note.slice(0, 250),
    }),
  });
  if (!res.ok) {
    throw new Error(`PayPal refund failed (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { id: string; status: string };
  return { refundId: data.id, status: data.status };
}

export async function verifyPayPalWebhookSignature(headers: Record<string, string | undefined>, webhookBody: unknown): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!isPayPalConfigured() || !webhookId) {
    if (env.NODE_ENV === 'production') return false;
    // Sandbox/local HMAC fallback using server secret for automated webhook tests
    const sig = headers['x-paypal-sandbox-hmac'];
    if (!sig) return false;
    const expected = crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(JSON.stringify(webhookBody)).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(sig, 'utf8');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  const token = await getAccessToken();
  const res = await fetch(`${getPayPalBaseUrl()}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auth_algo: headers['paypal-auth-algo'],
      cert_url: headers['paypal-cert-url'],
      transmission_id: headers['paypal-transmission-id'],
      transmission_sig: headers['paypal-transmission-sig'],
      transmission_time: headers['paypal-transmission-time'],
      webhook_id: webhookId,
      webhook_event: webhookBody,
    }),
  });
  if (!res.ok) return false;
  const data = (await res.json()) as { verification_status?: string };
  return data.verification_status === 'SUCCESS';
}
