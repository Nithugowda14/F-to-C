import mongoose from 'mongoose';
import { Notification } from '../models/Notification';
import { User } from '../models/User';
import { sendPushNotification } from '../providers/push.provider';
import { logger } from '../config/logger';

export async function notifyUser(params: {
  userId: string | mongoose.Types.ObjectId;
  title: string;
  body: string;
  type?: 'order' | 'promo' | 'support' | 'system' | 'alert';
  data?: Record<string, unknown>;
}): Promise<void> {
  try {
    await Notification.create({
      userId: params.userId,
      title: params.title,
      body: params.body,
      type: params.type ?? 'order',
      data: params.data,
    });

    const user = await User.findById(params.userId).select('fcmTokens preferences').lean();
    if (user && user.preferences?.allowPushNotifications !== false && user.fcmTokens?.length > 0) {
      const stringData: Record<string, string> = {};
      if (params.data) {
        for (const [k, v] of Object.entries(params.data)) {
          stringData[k] = String(v);
        }
      }
      await sendPushNotification({
        tokens: user.fcmTokens,
        title: params.title,
        body: params.body,
        data: stringData,
      });
    }
  } catch (err) {
    logger.warn({ err, userId: params.userId }, 'Notification delivery failed');
  }
}
