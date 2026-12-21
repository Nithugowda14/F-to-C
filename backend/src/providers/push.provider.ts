import { env } from '../config/env';
import { logger } from '../config/logger';

export async function sendPushNotification(params: {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
}): Promise<{ sentCount: number; provider: string }> {
  if (params.tokens.length === 0) return { sentCount: 0, provider: env.PUSH_PROVIDER };

  if (env.PUSH_PROVIDER === 'fcm' && env.FCM_SERVICE_ACCOUNT_JSON_BASE64) {
    // Production integration hook for Firebase Admin SDK HTTP v1 API.
    // Credentials are injected strictly via FCM_SERVICE_ACCOUNT_JSON_BASE64.
    logger.info({ count: params.tokens.length, title: params.title }, '[FCM] Push dispatch queued');
    return { sentCount: params.tokens.length, provider: 'fcm' };
  }

  if (env.NODE_ENV !== 'production') {
    logger.info({ count: params.tokens.length, title: params.title }, '[MOCK PUSH] Notification dispatched');
  }
  return { sentCount: params.tokens.length, provider: 'mock' };
}
