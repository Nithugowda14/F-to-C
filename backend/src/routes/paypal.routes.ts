import { Router } from 'express';
import { z } from 'zod';
import { Order } from '../models/Order';
import { PaymentTransaction } from '../models/PaymentTransaction';
import { authenticate, requirePermission } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { asyncHandler } from '../middleware/errorHandler';
import { recordAudit } from '../services/audit.service';
import { notifyUser } from '../services/notification.service';
import {
  capturePayPalOrder,
  createPayPalOrder,
  isPayPalConfigured,
  isPayPalEligible,
  refundPayPalCapture,
  verifyPayPalWebhookSignature,
} from '../providers/paypal.provider';
import { Errors } from '../utils/errors';

export const paypalRouter = Router();

// Public non-secret PayPal checkout configuration & India compliance notice
paypalRouter.get('/config', (_req, res) => {
  const mode = process.env.PAYPAL_MODE === 'live' ? 'live' : 'sandbox';
  const domesticInrAllowed = process.env.PAYPAL_DOMESTIC_INR_ALLOWED === 'true';
  res.json({
    success: true,
    data: {
      configured: isPayPalConfigured(),
      mode,
      domesticInrAllowed,
      supportedCurrencies: domesticInrAllowed ? ['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD', 'INR'] : ['USD', 'EUR', 'GBP', 'AUD', 'CAD', 'SGD'],
      indiaComplianceNote:
        'PayPal India supports cross-border international payments only (RBI PA-CB-E). For domestic INR orders in India, use Razorpay/Cashfree or Cash on Delivery.',
    },
  });
});

// PayPal Webhook (signature verified server-side)
paypalRouter.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    const verified = await verifyPayPalWebhookSignature(req.headers as Record<string, string | undefined>, req.body);
    if (!verified) {
      throw Errors.unauthorized('Invalid PayPal webhook signature', 'INVALID_WEBHOOK_SIGNATURE');
    }

    const event = req.body as {
      event_type?: string;
      resource?: { id?: string; supplementary_data?: { related_ids?: { order_id?: string } } };
    };
    const eventType = event.event_type || 'UNKNOWN';
    const relatedOrderId = event.resource?.supplementary_data?.related_ids?.order_id || event.resource?.id;

    if (relatedOrderId) {
      const tx = await PaymentTransaction.findOne({
        $or: [{ providerOrderId: relatedOrderId }, { providerTransactionId: event.resource?.id }],
      });
      if (tx) {
        tx.webhookEvents.push({ eventType, receivedAt: new Date(), verified: true });
        if (eventType === 'PAYMENT.CAPTURE.COMPLETED' && tx.status !== 'completed') {
          tx.status = 'completed';
          tx.providerTransactionId = event.resource?.id ?? tx.providerTransactionId;
          if (tx.orderId) {
            await Order.findByIdAndUpdate(tx.orderId, {
              $set: {
                'payment.status': 'paid',
                'payment.providerPaymentId': tx.providerTransactionId,
                'payment.paidAt': new Date(),
                status: 'confirmed',
              },
            });
          }
        } else if (eventType === 'PAYMENT.CAPTURE.DENIED') {
          tx.status = 'failed';
          tx.failureReason = 'PayPal capture denied via webhook';
        } else if (eventType === 'PAYMENT.CAPTURE.REFUNDED') {
          tx.status = 'refunded';
          tx.refundedAt = new Date();
        }
        await tx.save();
      }
    }

    res.json({ success: true, received: true, verified: true, eventType });
  }),
);

paypalRouter.use(authenticate);

// POST /api/v1/payments/paypal/orders
paypalRouter.post(
  '/orders',
  validate({
    body: z.object({
      orderId: z.string().regex(/^[0-9a-fA-F]{24}$/),
      currency: z.string().length(3).default('USD'),
      returnUrl: z.string().url(),
      cancelUrl: z.string().url(),
      idempotencyKey: z.string().min(8).max(100),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { orderId, currency, returnUrl, cancelUrl, idempotencyKey } = req.body as {
      orderId: string;
      currency: string;
      returnUrl: string;
      cancelUrl: string;
      idempotencyKey: string;
    };

    const existing = await PaymentTransaction.findOne({ idempotencyKey }).lean();
    if (existing) {
      res.json({ success: true, data: existing, idempotentReplay: true });
      return;
    }

    const eligibility = isPayPalEligible(currency);
    if (!eligibility.eligible) {
      throw Errors.badRequest(eligibility.reason || 'Currency not eligible for PayPal', undefined, 'PAYPAL_CURRENCY_INELIGIBLE');
    }

    const order = await Order.findOne({ _id: orderId, customerId: req.auth!.userId });
    if (!order) throw Errors.notFound('Order not found');
    if (order.payment.status === 'paid') {
      throw Errors.conflict('Order is already paid', 'DUPLICATE_PAYMENT');
    }

    // Server-side conversion only for non-INR cross-border sandbox previews
    const fxRate = Number(process.env.PAYPAL_INR_TO_USD_RATE || '0.012');
    const amount = currency.toUpperCase() === 'INR'
      ? order.pricing.grandTotal
      : Math.max(1, Math.round(order.pricing.grandTotal * fxRate * 100) / 100);

    const pp = await createPayPalOrder({
      orderNumber: order.orderNumber,
      amount,
      currency: currency.toUpperCase(),
      returnUrl,
      cancelUrl,
      idempotencyKey,
    });

    const tx = await PaymentTransaction.create({
      orderId: order._id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      provider: 'paypal',
      providerOrderId: pp.paypalOrderId,
      idempotencyKey,
      amount,
      currency: pp.currency,
      status: 'created',
      mode: pp.mode,
    });

    order.payment.providerOrderId = pp.paypalOrderId;
    await order.save();

    await recordAudit({ req, action: 'paypal.order_created', resource: 'payment', resourceId: String(tx._id), metadata: { amount, currency: pp.currency, mode: pp.mode } });
    res.status(201).json({ success: true, data: { transaction: tx, approvalUrl: pp.approvalUrl } });
  }),
);

// POST /api/v1/payments/paypal/orders/:paypalOrderId/capture
paypalRouter.post(
  '/orders/:paypalOrderId/capture',
  validate({ body: z.object({ idempotencyKey: z.string().min(8).max(100) }) }),
  asyncHandler(async (req, res) => {
    const tx = await PaymentTransaction.findOne({ providerOrderId: req.params.paypalOrderId, customerId: req.auth!.userId });
    if (!tx) throw Errors.notFound('PayPal transaction not found');
    if (tx.status === 'completed') {
      res.json({ success: true, data: tx, idempotentReplay: true });
      return;
    }

    const cap = await capturePayPalOrder(req.params.paypalOrderId, req.body.idempotencyKey);
    tx.providerTransactionId = cap.captureId;
    tx.payerEmail = cap.payerEmail;
    tx.status = cap.status === 'COMPLETED' ? 'completed' : 'failed';
    if (tx.status === 'failed') {
      tx.failureReason = `PayPal capture returned status ${cap.status}`;
    }
    await tx.save();

    if (tx.status === 'completed' && tx.orderId) {
      await Order.findByIdAndUpdate(tx.orderId, {
        $set: {
          'payment.status': 'paid',
          'payment.providerPaymentId': cap.captureId,
          'payment.paidAt': new Date(),
          status: 'confirmed',
        },
        $push: {
          statusHistory: { status: 'confirmed', note: `PayPal captured (${cap.captureId})`, at: new Date() },
        },
      });
      await notifyUser({
        userId: req.auth!.userId,
        title: 'PayPal Payment Confirmed',
        body: `Payment ${cap.captureId} verified for order ${tx.orderNumber}.`,
        type: 'order',
      });
    }

    await recordAudit({ req, action: 'paypal.captured', resource: 'payment', resourceId: String(tx._id), metadata: { status: tx.status, captureId: cap.captureId } });
    res.json({ success: true, data: tx });
  }),
);

// POST /api/v1/payments/paypal/orders/:paypalOrderId/cancel
paypalRouter.post(
  '/orders/:paypalOrderId/cancel',
  asyncHandler(async (req, res) => {
    const tx = await PaymentTransaction.findOne({ providerOrderId: req.params.paypalOrderId, customerId: req.auth!.userId });
    if (!tx) throw Errors.notFound('PayPal transaction not found');
    if (tx.status === 'completed') {
      throw Errors.conflict('Cannot cancel an already captured payment');
    }
    tx.status = 'cancelled';
    await tx.save();
    res.json({ success: true, data: tx });
  }),
);

// Admin: list PayPal transactions
paypalRouter.get(
  '/transactions',
  requirePermission('orders:read'),
  asyncHandler(async (_req, res) => {
    const items = await PaymentTransaction.find({ provider: 'paypal' })
      .populate('customerId', 'name email phone')
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    res.json({ success: true, data: items });
  }),
);

// Admin: refund PayPal capture
paypalRouter.post(
  '/transactions/:txId/refund',
  requirePermission('orders:refund'),
  validate({ body: z.object({ amount: z.number().positive().optional(), reason: z.string().min(3).max(250) }) }),
  asyncHandler(async (req, res) => {
    const tx = await PaymentTransaction.findById(req.params.txId);
    if (!tx || tx.provider !== 'paypal') throw Errors.notFound('PayPal transaction not found');
    if (tx.status !== 'completed' || !tx.providerTransactionId) {
      throw Errors.badRequest('Only completed captured PayPal transactions can be refunded');
    }
    const amt = req.body.amount ?? tx.amount;
    if (amt > tx.amount) throw Errors.badRequest('Refund amount exceeds captured amount');

    const ref = await refundPayPalCapture({
      captureId: tx.providerTransactionId,
      amount: amt,
      currency: tx.currency,
      note: req.body.reason,
      idempotencyKey: `ref-${tx._id}-${Date.now()}`,
    });
    tx.status = 'refunded';
    tx.refundId = ref.refundId;
    tx.refundAmount = amt;
    tx.refundReason = req.body.reason;
    tx.refundedAt = new Date();
    await tx.save();

    if (tx.orderId) {
      await Order.findByIdAndUpdate(tx.orderId, {
        $set: {
          status: 'refunded',
          'payment.status': 'refunded',
          'payment.refundId': ref.refundId,
          'payment.refundAmount': amt,
          'payment.refundReason': req.body.reason,
          'payment.refundedAt': new Date(),
        },
      });
    }

    await recordAudit({ req, action: 'paypal.refunded', resource: 'payment', resourceId: String(tx._id), metadata: { refundId: ref.refundId, amt } });
    res.json({ success: true, data: tx });
  }),
);
