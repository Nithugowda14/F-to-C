import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import hpp from 'hpp';
import mongoSanitize from 'express-mongo-sanitize';
import pinoHttp from 'pino-http';
import mongoose from 'mongoose';
import { env } from './config/env';
import { logger } from './config/logger';
import { attachRequestId } from './middleware/requestId';
import { globalRateLimiter } from './middleware/rateLimit';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { authRouter } from './routes/auth.routes';
import { catalogRouter } from './routes/catalog.routes';
import { cartRouter } from './routes/cart.routes';
import { orderRouter } from './routes/order.routes';
import { farmerRouter } from './routes/farmer.routes';
import { inventoryRouter } from './routes/inventory.routes';
import { deliveryRouter } from './routes/delivery.routes';
import { adminRouter } from './routes/admin.routes';
import { paypalRouter } from './routes/paypal.routes';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(attachRequestId);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (env.corsOriginList.includes(origin) || env.NODE_ENV !== 'production') {
          return callback(null, true);
        }
        return callback(new Error('CORS origin not allowed'));
      },
      credentials: true,
    }),
  );
  app.use(compression());
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(hpp());
  app.use(mongoSanitize({ replaceWith: '_' }));
  app.use(
    pinoHttp({
      logger,
      customProps: (req) => ({ requestId: (req as express.Request).requestId }),
      autoLogging: env.NODE_ENV !== 'test',
    }),
  );

  // Health & Readiness probes (unthrottled for load balancer / Kubernetes)
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'farmfresh-api', timestamp: new Date().toISOString() });
  });

  app.get('/ready', (_req, res) => {
    const dbReady = mongoose.connection.readyState === 1;
    res.status(dbReady ? 200 : 503).json({
      status: dbReady ? 'ready' : 'degraded',
      dbState: mongoose.connection.readyState,
      timestamp: new Date().toISOString(),
    });
  });

  app.use(globalRateLimiter);

  const apiBase = `/api/${env.API_VERSION}`;
  app.use(`${apiBase}/auth`, authRouter);
  app.use(`${apiBase}/catalog`, catalogRouter);
  app.use(`${apiBase}/cart`, cartRouter);
  app.use(`${apiBase}/orders`, orderRouter);
  app.use(`${apiBase}/farmers`, farmerRouter);
  app.use(`${apiBase}/inventory`, inventoryRouter);
  app.use(`${apiBase}/delivery`, deliveryRouter);
  app.use(`${apiBase}/admin`, adminRouter);
  app.use(`${apiBase}/payments/paypal`, paypalRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
