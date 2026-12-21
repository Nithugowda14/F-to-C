import pino from 'pino';
import { env } from './env';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.NODE_ENV === 'production' ? 'info' : 'debug',
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'passwordHash',
      'otp',
      'otpHash',
      'refreshToken',
      'accessToken',
      'bankAccountNumber',
      'upiId',
      'razorpaySignature',
    ],
    censor: '[REDACTED]',
  },
  base: { service: 'farmfresh-api', env: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
});
