import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { env } from '../config/env';
import { getRedisClient } from '../config/redis';

function createStore(prefix: string) {
  const client = getRedisClient();
  if (!client || !env.REDIS_ENABLED) return undefined;
  return new RedisStore({
    prefix: `rl:${prefix}:`,
    sendCommand: (...args: string[]) => client.call(args[0], ...args.slice(1)) as Promise<never>,
  });
}

const isTest = env.NODE_ENV === 'test';

export const globalRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isTest ? 10000 : 300,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('global'),
  message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests. Please slow down.' } },
});

export const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 8,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('otp'),
  message: {
    success: false,
    error: { code: 'OTP_RATE_LIMITED', message: 'Too many OTP requests. Try again in 15 minutes.' },
  },
});

export const adminAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 20,
  standardHeaders: true,
  legacyHeaders: false,
  store: createStore('admin_auth'),
  message: {
    success: false,
    error: { code: 'AUTH_RATE_LIMITED', message: 'Too many login attempts. Try again later.' },
  },
});
