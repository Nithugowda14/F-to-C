import mongoose from 'mongoose';
import { env } from './env';
import { logger } from './logger';

let transactionsSupported: boolean | null = null;

export async function connectDatabase(): Promise<void> {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);

  await mongoose.connect(env.MONGODB_URI, {
    maxPoolSize: env.MONGODB_MAX_POOL_SIZE,
    minPoolSize: env.MONGODB_MIN_POOL_SIZE,
    serverSelectionTimeoutMS: 10000,
    socketTimeoutMS: 45000,
    autoIndex: env.NODE_ENV !== 'production',
    readPreference: 'primaryPreferred',
    writeConcern: { w: 'majority', j: true },
  });

  logger.info({ poolSize: env.MONGODB_MAX_POOL_SIZE }, 'Connected to MongoDB');
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
  transactionsSupported = null;
}

/**
 * Checks whether the connected MongoDB deployment supports multi-document
 * transactions (replica set / sharded cluster). Standalone dev/test instances
 * fall back cleanly to single-document atomic conditional updates.
 */
export async function supportsTransactions(): Promise<boolean> {
  if (transactionsSupported !== null) return transactionsSupported;
  try {
    const admin = mongoose.connection.db?.admin();
    if (!admin) return false;
    const hello = await admin.command({ hello: 1 });
    transactionsSupported = Boolean(hello.setName || hello.msg === 'isdbgrid');
    return transactionsSupported;
  } catch {
    transactionsSupported = false;
    return false;
  }
}

export async function runInTransaction<T>(fn: (session: mongoose.ClientSession | null) => Promise<T>): Promise<T> {
  const canTransact = await supportsTransactions();
  if (!canTransact) {
    return fn(null);
  }
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
