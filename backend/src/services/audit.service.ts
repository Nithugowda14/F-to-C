import { Request } from 'express';
import { AuditLog } from '../models/AuditLog';
import { logger } from '../config/logger';

export interface AuditInput {
  req?: Request;
  actorId?: string;
  actorRole?: string;
  action: string;
  resource: string;
  resourceId?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(input: AuditInput): Promise<void> {
  try {
    await AuditLog.create({
      actorId: input.actorId ?? input.req?.auth?.userId,
      actorRole: input.actorRole ?? input.req?.auth?.role,
      action: input.action,
      resource: input.resource,
      resourceId: input.resourceId,
      requestId: input.req?.requestId,
      ip: input.req?.ip,
      userAgent: input.req?.header('user-agent')?.slice(0, 300),
      metadata: input.metadata,
    });
  } catch (err) {
    logger.warn({ err, action: input.action }, 'Failed to persist audit log entry');
  }
}
