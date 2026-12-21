import {
  encryptSensitiveField,
  decryptSensitiveField,
  maskAccountNumber,
  generateNumericOtp,
  generateOrderNumber,
  hmacSha256,
  timingSafeEqualHex,
} from '../src/utils/crypto';
import { sanitizeCsvCell, toCsv } from '../src/utils/csv';
import { parsePagination, buildPaginationMeta } from '../src/utils/pagination';
import { verifyPaymentSignature, verifyWebhookSignature } from '../src/providers/payment.provider';

describe('Crypto & Security Utilities', () => {
  it('encrypts and decrypts farmer bank account numbers with AES-256-GCM', () => {
    const secret = '1234567890123456';
    const enc = encryptSensitiveField(secret);
    expect(enc).toMatch(/^v1:/);
    expect(enc).not.toContain(secret);
    expect(decryptSensitiveField(enc)).toBe(secret);
  });

  it('masks sensitive payment identifiers safely', () => {
    expect(maskAccountNumber('123456789012')).toBe('********9012');
    expect(maskAccountNumber('12')).toBe('****');
  });

  it('generates 6-digit numeric OTPs and unique order numbers', () => {
    const otp = generateNumericOtp(6);
    expect(otp).toMatch(/^\d{6}$/);
    const ord1 = generateOrderNumber('FF');
    const ord2 = generateOrderNumber('FF');
    expect(ord1).not.toBe(ord2);
    expect(ord1.startsWith('FF-')).toBe(true);
  });

  it('performs constant-time hex comparison correctly', () => {
    const sig = hmacSha256('payload', 'secret');
    expect(timingSafeEqualHex(sig, sig)).toBe(true);
    expect(timingSafeEqualHex(sig, '0'.repeat(sig.length))).toBe(false);
    expect(timingSafeEqualHex(sig, 'short')).toBe(false);
  });
});

describe('CSV Injection Defense', () => {
  it('neutralizes formula injection characters (=, +, -, @)', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(sanitizeCsvCell('+1+1')).toBe('"\'+1+1"');
    expect(sanitizeCsvCell('-2+3')).toBe('"\'-2+3"');
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe('"\'@SUM(A1:A2)"');
    expect(sanitizeCsvCell('Tomato')).toBe('"Tomato"');
  });

  it('renders complete CSV tables with escaped headers and rows', () => {
    const csv = toCsv(['item', 'price'], [{ item: 'Fresh Tomato', price: 36 }]);
    expect(csv).toBe('"item","price"\n"Fresh Tomato","36"');
  });
});

describe('Pagination Helpers', () => {
  it('clamps bounds and computes skip offset safely', () => {
    const p = parsePagination({ page: '3', limit: '500' }, 20, 100);
    expect(p).toEqual({ page: 3, limit: 100, skip: 200 });
    expect(buildPaginationMeta(2, 10, 25)).toEqual({
      page: 2,
      limit: 10,
      total: 25,
      totalPages: 3,
      hasNext: true,
      hasPrev: true,
    });
  });
});

describe('Payment Signature Verification', () => {
  it('verifies mock payment HMAC signatures and rejects tampering', () => {
    const sig = hmacSha256('ord_1|pay_1', process.env.JWT_ACCESS_SECRET!);
    expect(
      verifyPaymentSignature({
        provider: 'mock',
        providerOrderId: 'ord_1',
        providerPaymentId: 'pay_1',
        signature: sig,
      }),
    ).toBe(true);
    expect(
      verifyPaymentSignature({
        provider: 'mock',
        providerOrderId: 'ord_1',
        providerPaymentId: 'pay_1',
        signature: 'forged_sig',
      }),
    ).toBe(false);
  });

  it('verifies webhook HMAC signatures on raw payload bytes', () => {
    const raw = Buffer.from(JSON.stringify({ event: 'payment.captured' }));
    const sig = hmacSha256(raw.toString('utf8'), process.env.JWT_ACCESS_SECRET!);
    expect(verifyWebhookSignature(raw, sig)).toBe(true);
    expect(verifyWebhookSignature(raw, 'bad_signature')).toBe(false);
  });
});
