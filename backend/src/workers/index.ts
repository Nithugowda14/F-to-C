import { Worker, Queue } from 'bullmq';
import { connectDatabase, disconnectDatabase } from '../config/database';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { InventoryBatch } from '../models/InventoryBatch';
import { Product } from '../models/Product';
import { Order } from '../models/Order';
import { StockAdjustment } from '../models/StockAdjustment';
import { restoreStockFromOrder } from '../services/inventory.service';
import mongoose from 'mongoose';

const QUEUE_NAME = 'farmfresh-maintenance';

async function expireStaleBatches() {
  const now = new Date();
  const expired = await InventoryBatch.find({ status: 'active', expiresAt: { $lte: now }, remainingQty: { $gt: 0 } }).limit(200);
  for (const batch of expired) {
    const qty = batch.remainingQty;
    batch.remainingQty = 0;
    batch.status = 'expired';
    await batch.save();
    await Product.findByIdAndUpdate(batch.productId, [
      { $set: { availableStock: { $max: [0, { $subtract: ['$availableStock', qty] }] } } },
    ]);
    await StockAdjustment.create({
      productId: batch.productId,
      batchId: batch._id,
      type: 'expiry',
      quantityDelta: -qty,
      reason: `Automated batch expiry sweep (${batch.batchCode})`,
      costImpact: Math.round(qty * batch.unitCost * 100) / 100,
      performedBy: new mongoose.Types.ObjectId('000000000000000000000000'),
    });
  }
  return { expiredBatches: expired.length };
}

async function releaseAbandonedOnlineOrders() {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  const stale = await Order.find({
    status: 'pending_payment',
    'payment.method': 'online',
    'payment.status': 'pending',
    createdAt: { $lte: cutoff },
  }).limit(100);

  for (const order of stale) {
    await restoreStockFromOrder({
      items: order.items,
      orderId: order._id as mongoose.Types.ObjectId,
      actorId: '000000000000000000000000',
      reason: `Abandoned online payment timeout for ${order.orderNumber}`,
      session: null,
    });
    order.status = 'cancelled';
    order.cancellationReason = 'Payment timed out after 30 minutes';
    order.cancelledAt = new Date();
    order.statusHistory.push({ status: 'cancelled', note: 'Auto-cancelled due to unpaid timeout', at: new Date() });
    await order.save();
  }
  return { releasedOrders: stale.length };
}

async function startWorker() {
  await connectDatabase();

  if (!env.REDIS_ENABLED) {
    logger.info('Redis disabled — running maintenance jobs on local interval (every 15m)');
    const runSweep = async () => {
      try {
        const [b, o] = await Promise.all([expireStaleBatches(), releaseAbandonedOnlineOrders()]);
        logger.info({ ...b, ...o }, 'Maintenance sweep completed');
      } catch (err) {
        logger.error({ err }, 'Maintenance sweep failed');
      }
    };
    await runSweep();
    setInterval(() => void runSweep(), 15 * 60 * 1000);
    return;
  }

  const connection = { url: env.REDIS_URL };
  const queue = new Queue(QUEUE_NAME, { connection });
  await queue.upsertJobScheduler(
    'repeat-expire-batches',
    { every: 15 * 60 * 1000 },
    { name: 'expire-batches', data: {} },
  );
  await queue.upsertJobScheduler(
    'repeat-abandoned-orders',
    { every: 5 * 60 * 1000 },
    { name: 'release-abandoned-orders', data: {} },
  );

  const worker = new Worker(
    QUEUE_NAME,
    async (job) => {
      if (job.name === 'expire-batches') return expireStaleBatches();
      if (job.name === 'release-abandoned-orders') return releaseAbandonedOnlineOrders();
      return { skipped: true };
    },
    { connection, concurrency: 4 },
  );

  worker.on('completed', (job, result) => logger.info({ job: job.name, result }, 'Worker job completed'));
  worker.on('failed', (job, err) => logger.error({ job: job?.name, err }, 'Worker job failed'));

  const shutdown = async () => {
    await worker.close();
    await queue.close();
    await disconnectDatabase();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

startWorker().catch((err) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
