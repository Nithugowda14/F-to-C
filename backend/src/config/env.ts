import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  API_VERSION: z.string().default('v1'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),

  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/farmfresh'),
  MONGODB_MAX_POOL_SIZE: z.coerce.number().int().min(5).max(500).default(100),
  MONGODB_MIN_POOL_SIZE: z.coerce.number().int().min(0).max(100).default(10),

  REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
  REDIS_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === 'true'),

  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-minimum-32-chars-change-prod'),
  JWT_REFRESH_SECRET: z.string().min(16).default('dev-refresh-secret-minimum-32-chars-change-prod'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  FIELD_ENCRYPTION_KEY: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://127.0.0.1:3000'),

  SMS_PROVIDER: z.enum(['mock', 'msg91', 'twilio']).default('mock'),
  MSG91_AUTH_KEY: z.string().optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().optional(),
  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  TWILIO_FROM_NUMBER: z.string().optional(),
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  OTP_DEV_FIXED_CODE: z.string().optional(),

  PAYMENT_PROVIDER: z.enum(['mock', 'razorpay', 'cashfree']).default('mock'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  CASHFREE_APP_ID: z.string().optional(),
  CASHFREE_SECRET_KEY: z.string().optional(),
  CASHFREE_WEBHOOK_SECRET: z.string().optional(),

  PUSH_PROVIDER: z.enum(['mock', 'fcm']).default('mock'),
  FCM_SERVICE_ACCOUNT_JSON_BASE64: z.string().optional(),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  throw new Error(`Invalid environment configuration: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`);
}

const config = parsed.data;

// Enforce strict production safety invariants
if (config.NODE_ENV === 'production') {
  const weakSecrets = ['change-me', 'dev-access-secret', 'dev-refresh-secret'];
  if (weakSecrets.some((s) => config.JWT_ACCESS_SECRET.includes(s) || config.JWT_REFRESH_SECRET.includes(s))) {
    throw new Error('Production startup aborted: weak default JWT secrets detected.');
  }
  if (config.JWT_ACCESS_SECRET.length < 32 || config.JWT_REFRESH_SECRET.length < 32) {
    throw new Error('Production startup aborted: JWT secrets must be at least 32 characters.');
  }
  if (config.SMS_PROVIDER === 'msg91' && (!config.MSG91_AUTH_KEY || !config.MSG91_OTP_TEMPLATE_ID)) {
    throw new Error('Production startup aborted: MSG91 credentials missing.');
  }
  if (config.SMS_PROVIDER === 'twilio' && (!config.TWILIO_ACCOUNT_SID || !config.TWILIO_AUTH_TOKEN || !config.TWILIO_FROM_NUMBER)) {
    throw new Error('Production startup aborted: Twilio credentials missing.');
  }
  if (config.PAYMENT_PROVIDER === 'razorpay' && (!config.RAZORPAY_KEY_ID || !config.RAZORPAY_KEY_SECRET || !config.RAZORPAY_WEBHOOK_SECRET)) {
    throw new Error('Production startup aborted: Razorpay credentials missing.');
  }
  if (config.PAYMENT_PROVIDER === 'cashfree' && (!config.CASHFREE_APP_ID || !config.CASHFREE_SECRET_KEY || !config.CASHFREE_WEBHOOK_SECRET)) {
    throw new Error('Production startup aborted: Cashfree credentials missing.');
  }
}

export const env = {
  ...config,
  corsOriginList: config.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean),
};
