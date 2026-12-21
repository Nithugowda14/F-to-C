import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { Session } from '../models/Session';
import { User } from '../models/User';
import { Permission, ROLE_PERMISSIONS, UserRole } from '../types/auth';
import { Errors } from '../utils/errors';

interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  sid: string;
  name?: string;
  email?: string;
  phone?: string;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
    issuer: 'farmfresh-api',
    audience: 'farmfresh-clients',
  });
}

export function signRefreshToken(payload: { sub: string; sid: string }): string {
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: `${env.JWT_REFRESH_TTL_DAYS}d` as jwt.SignOptions['expiresIn'],
    issuer: 'farmfresh-api',
    audience: 'farmfresh-refresh',
  });
}

export function verifyRefreshToken(token: string): { sub: string; sid: string } {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
    issuer: 'farmfresh-api',
    audience: 'farmfresh-refresh',
  }) as jwt.JwtPayload;
  if (!decoded.sub || !decoded.sid) {
    throw Errors.unauthorized('Invalid refresh token payload');
  }
  return { sub: String(decoded.sub), sid: String(decoded.sid) };
}

function parseBearer(req: Request): string | null {
  const header = req.header('authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = parseBearer(req);
  if (!token) {
    next(Errors.unauthorized('Missing Bearer access token'));
    return;
  }
  let decoded: AccessTokenPayload;
  try {
    decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'farmfresh-api',
      audience: 'farmfresh-clients',
    }) as AccessTokenPayload;
  } catch {
    next(Errors.unauthorized('Invalid or expired access token'));
    return;
  }

  try {
    const [session, user] = await Promise.all([
      Session.findOne({
        _id: decoded.sid,
        userId: decoded.sub,
        revokedAt: { $exists: false },
        expiresAt: { $gt: new Date() },
      })
        .select('_id')
        .lean(),
      User.findById(decoded.sub).select('role isActive isDeleted name email phone').lean(),
    ]);

    if (!session || !user || !user.isActive || user.isDeleted) {
      next(Errors.unauthorized('Session is no longer active'));
      return;
    }

    req.auth = {
      userId: decoded.sub,
      role: user.role,
      sessionId: decoded.sid,
      name: user.name,
      email: user.email,
      phone: user.phone,
      permissions: ROLE_PERMISSIONS[user.role] ?? [],
    };
    next();
  } catch (err) {
    next(err);
  }
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = parseBearer(req);
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: 'farmfresh-api',
      audience: 'farmfresh-clients',
    }) as AccessTokenPayload;
    req.auth = {
      userId: decoded.sub,
      role: decoded.role,
      sessionId: decoded.sid,
      name: decoded.name,
      email: decoded.email,
      phone: decoded.phone,
      permissions: ROLE_PERMISSIONS[decoded.role] ?? [],
    };
  } catch {
    // Ignore invalid token for optional auth
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(Errors.unauthorized());
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(Errors.forbidden('Your role does not allow access to this resource'));
      return;
    }
    next();
  };
}

export function requirePermission(...permissions: Permission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(Errors.unauthorized());
      return;
    }
    if (req.auth.role === 'super_admin') {
      next();
      return;
    }
    const allowed = permissions.every((p) => req.auth!.permissions.includes(p));
    if (!allowed) {
      next(Errors.forbidden(`Missing required permission: ${permissions.join(', ')}`));
      return;
    }
    next();
  };
}
