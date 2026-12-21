import { env } from '../config/env';
import { logger } from '../config/logger';

export interface SmsSendResult {
  delivered: boolean;
  provider: string;
  referenceId?: string;
}

export async function sendOtpSms(phone: string, otp: string): Promise<SmsSendResult> {
  if (env.SMS_PROVIDER === 'msg91') {
    const url = 'https://control.msg91.com/api/v5/otp';
    const res = await fetch(`${url}?template_id=${encodeURIComponent(env.MSG91_OTP_TEMPLATE_ID ?? '')}&mobile=${encodeURIComponent(phone.replace(/\+/g, ''))}&otp=${encodeURIComponent(otp)}`, {
      method: 'POST',
      headers: { authkey: env.MSG91_AUTH_KEY ?? '', 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`MSG91 OTP dispatch failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { request_id?: string };
    return { delivered: true, provider: 'msg91', referenceId: body.request_id };
  }

  if (env.SMS_PROVIDER === 'twilio') {
    const sid = env.TWILIO_ACCOUNT_SID ?? '';
    const token = env.TWILIO_AUTH_TOKEN ?? '';
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const form = new URLSearchParams({
      To: phone,
      From: env.TWILIO_FROM_NUMBER ?? '',
      Body: `Your FarmFresh Direct login OTP is ${otp}. Valid for ${Math.round(env.OTP_TTL_SECONDS / 60)} minutes. Do not share.`,
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok) {
      throw new Error(`Twilio OTP dispatch failed with HTTP ${res.status}`);
    }
    const body = (await res.json()) as { sid?: string };
    return { delivered: true, provider: 'twilio', referenceId: body.sid };
  }

  // Mock / development mode — NEVER logs OTP in production
  if (env.NODE_ENV !== 'production') {
    logger.info({ phone, otpPreview: otp }, '[MOCK SMS] Dispatched OTP');
  }
  return { delivered: true, provider: 'mock', referenceId: `mock-sms-${Date.now()}` };
}
