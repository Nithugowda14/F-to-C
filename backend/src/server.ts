import { createApp } from './app';
import { env } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { closeRedis, getRedisClient } from './config/redis';
import { logger } from './config/logger';

async function bootstrap() {
  await connectDatabase();
  if (env.REDIS_ENABLED) {
    getRedisClient();
  }

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT, version: env.API_VERSION }, 'FarmFresh API listening');
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Graceful shutdown initiated');
    server.close(async () => {
      await Promise.allSettled([disconnectDatabase(), closeRedis()]);
      logger.info('Shutdown complete');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 15000).unref();
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => {
    logger.error({ err }, 'Unhandled promise rejection');
  });
}

bootstrap().catch((err) => {
  logger.fatal({ err }, 'Fatal startup failure');
  process.exit(1);
});
