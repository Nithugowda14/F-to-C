import { Router } from 'express';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { User } from '../models/User';
import { Session } from '../models/Session';
import { OtpChallenge } from '../models/OtpChallenge';
import { Order } from '../models/Order';
import { SupportTicket } from '../models/SupportTicket';
import { env } from '../config/env';
import { ADMIN_ROLES, ROLE_PERMISSIONS } from '../types/auth';
import {
  authenticate,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../middleware/auth';
import { validate } from '../middleware/validate';
import { adminAuthLimiter, otpRequestLimiter } from '../middleware/rateLimit';
import { asyncHandler } from '../middleware/errorHandler';
import { Errors } from '../utils/errors';
import { generateNumericOtp, sha256, timingSafeEqualHex } from '../utils/crypto';
import { sendOtpSms } from '../providers/sms.provider';
import { recordAudit } from '../services/audit.service';

export const authRouter = Router();

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[1-9]\d{9,14}$/, 'Enter a valid mobile number (e.g. +919876543210)');

async function createSessionTokens(user: {
  _id: mongoose.Types.ObjectId;
  role: (typeof ADMIN_ROLES)[number] | 'customer' | 'rider';
  name: string;
  email?: string;
  phone?: string;
}, reqMeta: { ip?: string; userAgent?: string }) {
  const sessionId = new mongoose.Types.ObjectId();
  const refreshToken = signRefreshToken({ sub: String(user._id), sid: String(sessionId) });
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);

  await Session.create({
    _id: sessionId,
    userId: user._id,
    refreshTokenHash: sha256(refreshToken),
    ip: reqMeta.ip,
    userAgent: reqMeta.userAgent?.slice(0, 300),
    expiresAt,
  });

  const accessToken = signAccessToken({
    sub: String(user._id),
    role: user.role,
    sid: String(sessionId),
    name: user.name,
    email: user.email,
    phone: user.phone,
  });

  return {
    accessToken,
    refreshToken,
    expiresIn: env.JWT_ACCESS_TTL,
  };
}

// ==========================================
// Customer Email/Phone + Password Registration, Login & Reset (separate from Admin/Rider)
// ==========================================

// POST /api/v1/auth/customer/register
authRouter.post(
  '/customer/register',
  adminAuthLimiter,
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120),
      phone: phoneSchema,
      email: z.string().email().trim().toLowerCase(),
      password: z.string().min(6).max(128),
      privacyAccepted: z.boolean().default(true),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { name, phone, email, password, privacyAccepted } = req.body as {
      name: string;
      phone: string;
      email: string;
      password: string;
      privacyAccepted: boolean;
    };
    const normalizedPhone = phone.startsWith('+') ? phone : `+91${phone.replace(/^0+/, '')}`;
    const existing = await User.findOne({ $or: [{ email }, { phone: normalizedPhone }], isDeleted: false }).lean();
    if (existing) {
      throw Errors.conflict('An account with this email or mobile number already exists.', 'ACCOUNT_EXISTS');
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({
      name,
      email,
      phone: normalizedPhone,
      passwordHash,
      role: 'customer',
      isActive: true,
      consent: { privacyAcceptedAt: privacyAccepted ? new Date() : undefined, marketingOptIn: false },
      lastLoginAt: new Date(),
    });

    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({ req, actorId: String(user._id), actorRole: 'customer', action: 'auth.customer_registered', resource: 'user', resourceId: String(user._id) });

    res.status(201).json({
      success: true,
      data: {
        ...tokens,
        user: { id: user._id, name: user.name, email: user.email, phone: user.phone, role: user.role, addresses: user.addresses },
      },
    });
  }),
);

// POST /api/v1/auth/customer/login
authRouter.post(
  '/customer/login',
  adminAuthLimiter,
  validate({
    body: z.object({
      identifier: z.string().trim().min(3).max(160),
      password: z.string().min(6).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { identifier, password } = req.body as { identifier: string; password: string };
    const lower = identifier.toLowerCase();
    const normPhone = identifier.startsWith('+') ? identifier : `+91${identifier.replace(/^0+/, '')}`;
    const user = await User.findOne({
      role: 'customer',
      isDeleted: false,
      $or: [{ email: lower }, { phone: identifier }, { phone: normPhone }],
    }).select('+passwordHash');

    if (!user || !user.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
      throw Errors.unauthorized('Invalid email/mobile number or password', 'INVALID_CREDENTIALS');
    }
    if (!user.isActive) {
      throw Errors.forbidden('Your account has been suspended. Please contact support.', 'ACCOUNT_SUSPENDED');
    }

    user.lastLoginAt = new Date();
    await user.save();
    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({ req, actorId: String(user._id), actorRole: 'customer', action: 'auth.customer_login', resource: 'user', resourceId: String(user._id) });

    res.json({
      success: true,
      data: {
        ...tokens,
        user: { id: user._id, name: user.name, email: user.email, phone: user.phone, role: user.role, addresses: user.addresses },
      },
    });
  }),
);

// POST /api/v1/auth/password/forgot
authRouter.post(
  '/password/forgot',
  otpRequestLimiter,
  validate({ body: z.object({ identifier: z.string().trim().min(3).max(160) }) }),
  asyncHandler(async (req, res) => {
    const { identifier } = req.body as { identifier: string };
    const lower = identifier.toLowerCase();
    const normPhone = identifier.startsWith('+') ? identifier : `+91${identifier.replace(/^0+/, '')}`;
    const user = await User.findOne({
      role: 'customer',
      isDeleted: false,
      $or: [{ email: lower }, { phone: identifier }, { phone: normPhone }],
    }).lean();

    if (!user) {
      // Do not leak account existence
      res.json({ success: true, data: { sent: true, message: 'If an account matches, a 6-digit reset code was issued.' } });
      return;
    }

    const code = generateNumericOtp(6);
    const key = user.phone || user.email || String(user._id);
    await OtpChallenge.create({
      phone: `reset:${key}`,
      otpHash: sha256(`reset:${key}:${code}:${env.JWT_ACCESS_SECRET}`),
      attempts: 0,
      maxAttempts: 5,
      expiresAt: new Date(Date.now() + 600 * 1000),
      ip: req.ip,
    });
    if (user.phone) {
      await sendOtpSms(user.phone, code).catch(() => undefined);
    }
    res.json({
      success: true,
      data: {
        sent: true,
        message: 'If an account matches, a 6-digit reset code was issued.',
        ...(env.NODE_ENV !== 'production' && env.SMS_PROVIDER === 'mock' ? { devResetCode: code } : {}),
      },
    });
  }),
);

// POST /api/v1/auth/password/reset
authRouter.post(
  '/password/reset',
  otpRequestLimiter,
  validate({
    body: z.object({
      identifier: z.string().trim().min(3).max(160),
      code: z.string().regex(/^\d{6}$/, 'Reset code must be 6 digits'),
      newPassword: z.string().min(6).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { identifier, code, newPassword } = req.body as { identifier: string; code: string; newPassword: string };
    const lower = identifier.toLowerCase();
    const normPhone = identifier.startsWith('+') ? identifier : `+91${identifier.replace(/^0+/, '')}`;
    const user = await User.findOne({
      role: 'customer',
      isDeleted: false,
      $or: [{ email: lower }, { phone: identifier }, { phone: normPhone }],
    });
    if (!user) throw Errors.badRequest('Invalid reset code or account');

    const key = user.phone || user.email || String(user._id);
    const challenge = await OtpChallenge.findOne({
      phone: `reset:${key}`,
      consumedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });
    if (!challenge || challenge.attempts >= challenge.maxAttempts) {
      throw Errors.badRequest('Reset code expired or invalid');
    }

    const expected = sha256(`reset:${key}:${code}:${env.JWT_ACCESS_SECRET}`);
    if (!timingSafeEqualHex(challenge.otpHash, expected)) {
      challenge.attempts += 1;
      await challenge.save();
      throw Errors.badRequest('Invalid reset code');
    }

    challenge.consumedAt = new Date();
    await challenge.save();
    user.passwordHash = await bcrypt.hash(newPassword, 12);
    await user.save();
    await Session.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
    await recordAudit({ req, actorId: String(user._id), actorRole: 'customer', action: 'auth.password_reset', resource: 'user', resourceId: String(user._id) });

    res.json({ success: true, data: { reset: true } });
  }),
);

// POST /api/v1/auth/otp/request
authRouter.post(
  '/otp/request',
  otpRequestLimiter,
  validate({ body: z.object({ phone: phoneSchema }) }),
  asyncHandler(async (req, res) => {
    const { phone } = req.body as { phone: string };
    const normalizedPhone = phone.startsWith('+') ? phone : `+91${phone.replace(/^0+/, '')}`;

    const otp =
      env.NODE_ENV !== 'production' && env.OTP_DEV_FIXED_CODE
        ? env.OTP_DEV_FIXED_CODE
        : generateNumericOtp(6);

    await OtpChallenge.create({
      phone: normalizedPhone,
      otpHash: sha256(`${normalizedPhone}:${otp}:${env.JWT_ACCESS_SECRET}`),
      attempts: 0,
      maxAttempts: env.OTP_MAX_ATTEMPTS,
      expiresAt: new Date(Date.now() + env.OTP_TTL_SECONDS * 1000),
      ip: req.ip,
    });

    const smsResult = await sendOtpSms(normalizedPhone, otp);

    res.json({
      success: true,
      data: {
        phone: normalizedPhone,
        expiresInSeconds: env.OTP_TTL_SECONDS,
        provider: smsResult.provider,
        ...(env.NODE_ENV !== 'production' && env.SMS_PROVIDER === 'mock' ? { devOtp: otp } : {}),
      },
    });
  }),
);

// POST /api/v1/auth/otp/verify
authRouter.post(
  '/otp/verify',
  otpRequestLimiter,
  validate({
    body: z.object({
      phone: phoneSchema,
      otp: z.string().regex(/^\d{6}$/, 'OTP must be 6 digits'),
      name: z.string().trim().min(2).max(120).optional(),
      privacyAccepted: z.boolean().optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { phone, otp, name, privacyAccepted } = req.body as {
      phone: string;
      otp: string;
      name?: string;
      privacyAccepted?: boolean;
    };
    const normalizedPhone = phone.startsWith('+') ? phone : `+91${phone.replace(/^0+/, '')}`;

    const challenge = await OtpChallenge.findOne({
      phone: normalizedPhone,
      consumedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 });

    if (!challenge) {
      throw Errors.badRequest('OTP expired or not found. Please request a new OTP.', undefined, 'OTP_EXPIRED');
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw Errors.tooManyRequests('Maximum OTP verification attempts exceeded. Request a new OTP.');
    }

    const expectedHash = sha256(`${normalizedPhone}:${otp}:${env.JWT_ACCESS_SECRET}`);
    if (!timingSafeEqualHex(challenge.otpHash, expectedHash)) {
      challenge.attempts += 1;
      await challenge.save();
      throw Errors.badRequest('Invalid OTP code', undefined, 'INVALID_OTP');
    }

    challenge.consumedAt = new Date();
    await challenge.save();

    let user = await User.findOne({ phone: normalizedPhone, isDeleted: false });
    let isNewUser = false;
    if (!user) {
      isNewUser = true;
      user = await User.create({
        phone: normalizedPhone,
        name: name ?? 'Fresh Customer',
        role: 'customer',
        consent: {
          privacyAcceptedAt: privacyAccepted ? new Date() : undefined,
          marketingOptIn: false,
        },
        lastLoginAt: new Date(),
      });
    } else {
      if (!user.isActive) {
        throw Errors.forbidden('Your account has been suspended. Please contact support.', 'ACCOUNT_SUSPENDED');
      }
      user.lastLoginAt = new Date();
      if (privacyAccepted && !user.consent.privacyAcceptedAt) {
        user.consent.privacyAcceptedAt = new Date();
      }
      await user.save();
    }

    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({
      req,
      actorId: String(user._id),
      actorRole: user.role,
      action: isNewUser ? 'auth.register_otp' : 'auth.login_otp',
      resource: 'user',
      resourceId: String(user._id),
    });

    res.json({
      success: true,
      data: {
        isNewUser,
        ...tokens,
        user: {
          id: user._id,
          name: user.name,
          phone: user.phone,
          email: user.email,
          role: user.role,
          addresses: user.addresses,
          preferences: user.preferences,
        },
      },
    });
  }),
);

// POST /api/v1/auth/rider/login (delivery riders only)
authRouter.post(
  '/rider/login',
  adminAuthLimiter,
  validate({
    body: z.object({
      email: z.string().email().trim().toLowerCase(),
      password: z.string().min(6).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as { email: string; password: string };
    const user = await User.findOne({ email, role: 'rider', isDeleted: false }).select('+passwordHash');
    if (!user || !user.passwordHash) {
      throw Errors.unauthorized('Invalid rider email or password', 'INVALID_CREDENTIALS');
    }
    if (!user.isActive) {
      throw Errors.forbidden('Rider account is deactivated', 'ACCOUNT_SUSPENDED');
    }
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw Errors.unauthorized('Invalid rider email or password', 'INVALID_CREDENTIALS');
    }
    user.lastLoginAt = new Date();
    await user.save();
    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({
      req,
      actorId: String(user._id),
      actorRole: 'rider',
      action: 'auth.rider_login',
      resource: 'user',
      resourceId: String(user._id),
    });
    res.json({
      success: true,
      data: {
        ...tokens,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          riderMeta: user.riderMeta,
        },
      },
    });
  }),
);

// POST /api/v1/auth/admin/login (staff/admin only)
authRouter.post(
  '/admin/login',
  adminAuthLimiter,
  validate({
    body: z.object({
      email: z.string().trim().min(3).max(160).toLowerCase(),
      password: z.string().min(6).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as { email: string; password: string };
    const user = await User.findOne({ email, isDeleted: false }).select('+passwordHash');

    if (!user || !user.passwordHash) {
      throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (!ADMIN_ROLES.includes(user.role as (typeof ADMIN_ROLES)[number])) {
      throw Errors.forbidden('Not authorized for admin/staff login');
    }
    if (!user.isActive) {
      throw Errors.forbidden('Account is deactivated', 'ACCOUNT_SUSPENDED');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      await recordAudit({
        req,
        actorId: String(user._id),
        actorRole: user.role,
        action: 'auth.admin_login_failed',
        resource: 'user',
        resourceId: String(user._id),
      });
      throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    user.lastLoginAt = new Date();
    await user.save();

    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({
      req,
      actorId: String(user._id),
      actorRole: user.role,
      action: 'auth.admin_login',
      resource: 'user',
      resourceId: String(user._id),
    });

    res.json({
      success: true,
      data: {
        ...tokens,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          permissions: ROLE_PERMISSIONS[user.role] ?? [],
        },
      },
    });
  }),
);

// POST /api/v1/auth/rider/login (rider-only)
authRouter.post(
  '/rider/login',
  adminAuthLimiter,
  validate({
    body: z.object({
      email: z.string().trim().email().toLowerCase(),
      password: z.string().min(6).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as { email: string; password: string };
    const user = await User.findOne({ email, role: 'rider', isDeleted: false }).select('+passwordHash');

    if (!user || !user.passwordHash) {
      throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (!user.isActive) {
      throw Errors.forbidden('Account is deactivated', 'ACCOUNT_SUSPENDED');
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      await recordAudit({
        req,
        actorId: String(user._id),
        actorRole: 'rider',
        action: 'auth.rider_login_failed',
        resource: 'user',
        resourceId: String(user._id),
      });
      throw Errors.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }

    user.lastLoginAt = new Date();
    await user.save();
    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    await recordAudit({
      req,
      actorId: String(user._id),
      actorRole: 'rider',
      action: 'auth.rider_login',
      resource: 'user',
      resourceId: String(user._id),
    });

    res.json({
      success: true,
      data: {
        ...tokens,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          phone: user.phone,
          role: user.role,
          permissions: ROLE_PERMISSIONS[user.role] ?? [],
        },
      },
    });
  }),
);

// POST /api/v1/auth/refresh (with token rotation)
authRouter.post(
  '/refresh',
  validate({ body: z.object({ refreshToken: z.string().min(20) }) }),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as { refreshToken: string };
    let payload: { sub: string; sid: string };
    try {
      payload = verifyRefreshToken(refreshToken);
    } catch {
      throw Errors.unauthorized('Invalid or expired refresh token');
    }

    const tokenHash = sha256(refreshToken);
    const session = await Session.findOne({
      _id: payload.sid,
      userId: payload.sub,
      refreshTokenHash: tokenHash,
      revokedAt: { $exists: false },
      expiresAt: { $gt: new Date() },
    });

    if (!session) {
      // Potential token reuse attack: revoke all sessions for this user
      await Session.updateMany({ userId: payload.sub, revokedAt: { $exists: false } }, { $set: { revokedAt: new Date() } });
      throw Errors.unauthorized('Session invalidated. Please sign in again.', 'SESSION_REVOKED');
    }

    const user = await User.findOne({ _id: payload.sub, isActive: true, isDeleted: false });
    if (!user) {
      throw Errors.unauthorized('Account unavailable');
    }

    session.revokedAt = new Date();
    await session.save();

    const tokens = await createSessionTokens(user, { ip: req.ip, userAgent: req.header('user-agent') });
    res.json({ success: true, data: tokens });
  }),
);

// POST /api/v1/auth/logout
authRouter.post(
  '/logout',
  authenticate,
  asyncHandler(async (req, res) => {
    await Session.findByIdAndUpdate(req.auth!.sessionId, { $set: { revokedAt: new Date() } });
    res.json({ success: true, data: { loggedOut: true } });
  }),
);

// POST /api/v1/auth/change-password
authRouter.post(
  '/change-password',
  authenticate,
  validate({
    body: z.object({
      currentPassword: z.string().min(6).max(128),
      newPassword: z.string().min(8).max(128),
    }),
  }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId).select('+passwordHash');
    if (!user || !user.passwordHash) throw Errors.badRequest('Password login is not enabled for this account');
    const ok = await bcrypt.compare(req.body.currentPassword, user.passwordHash);
    if (!ok) throw Errors.unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
    user.passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    await user.save();
    await Session.updateMany(
      { userId: user._id, _id: { $ne: req.auth!.sessionId }, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    await recordAudit({ req, action: 'auth.password_changed', resource: 'user', resourceId: String(user._id) });
    res.json({ success: true, data: { changed: true } });
  }),
);

// POST /api/v1/auth/logout-all
authRouter.post(
  '/logout-all',
  authenticate,
  asyncHandler(async (req, res) => {
    await Session.updateMany(
      { userId: req.auth!.userId, revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
    res.json({ success: true, data: { loggedOutAll: true } });
  }),
);

// GET /api/v1/auth/me
authRouter.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findOne({ _id: req.auth!.userId, isDeleted: false }).lean();
    if (!user) throw Errors.notFound('User not found');
    res.json({
      success: true,
      data: {
        id: user._id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role] ?? [],
        addresses: user.addresses,
        preferences: user.preferences,
        riderMeta: user.riderMeta,
        consent: user.consent,
        createdAt: user.createdAt,
      },
    });
  }),
);

// PATCH /api/v1/auth/me
authRouter.patch(
  '/me',
  authenticate,
  validate({
    body: z.object({
      name: z.string().trim().min(2).max(120).optional(),
      email: z.string().email().trim().toLowerCase().optional(),
      preferences: z
        .object({
          language: z.string().min(2).max(10).optional(),
          preferredSlotId: z.string().optional(),
          allowSmsNotifications: z.boolean().optional(),
          allowPushNotifications: z.boolean().optional(),
          allowWhatsAppUpdates: z.boolean().optional(),
          ecoPackaging: z.boolean().optional(),
        })
        .optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const updates: Record<string, unknown> = {};
    if (req.body.name) updates.name = req.body.name;
    if (req.body.email) updates.email = req.body.email;
    if (req.body.preferences) {
      for (const [k, v] of Object.entries(req.body.preferences)) {
        if (v !== undefined) updates[`preferences.${k}`] = v;
      }
    }
    const user = await User.findByIdAndUpdate(req.auth!.userId, { $set: updates }, { new: true }).lean();
    if (!user) throw Errors.notFound('User not found');
    res.json({ success: true, data: user });
  }),
);

// POST /api/v1/auth/me/fcm-token
authRouter.post(
  '/me/fcm-token',
  authenticate,
  validate({ body: z.object({ token: z.string().min(10).max(500) }) }),
  asyncHandler(async (req, res) => {
    await User.findByIdAndUpdate(req.auth!.userId, { $addToSet: { fcmTokens: req.body.token } });
    res.json({ success: true, data: { registered: true } });
  }),
);

const addressBodySchema = z.object({
  label: z.string().trim().min(1).max(40),
  recipientName: z.string().trim().min(2).max(80),
  phone: phoneSchema,
  line1: z.string().trim().min(4).max(200),
  line2: z.string().trim().max(200).optional(),
  landmark: z.string().trim().max(120).optional(),
  city: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit pincode'),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).optional(),
  isDefault: z.boolean().optional(),
});

// POST /api/v1/auth/me/addresses
authRouter.post(
  '/me/addresses',
  authenticate,
  validate({ body: addressBodySchema }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId);
    if (!user) throw Errors.notFound('User not found');
    if (user.addresses.length >= 15) {
      throw Errors.badRequest('Maximum 15 saved addresses allowed');
    }
    const shouldDefault = Boolean(req.body.isDefault) || user.addresses.length === 0;
    if (shouldDefault) {
      user.addresses.forEach((a) => {
        a.isDefault = false;
      });
    }
    user.addresses.push({ ...req.body, isDefault: shouldDefault });
    await user.save();
    res.status(201).json({ success: true, data: user.addresses });
  }),
);

// PATCH /api/v1/auth/me/addresses/:addressId
authRouter.patch(
  '/me/addresses/:addressId',
  authenticate,
  validate({ body: addressBodySchema.partial() }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId);
    if (!user) throw Errors.notFound('User not found');
    const addr = user.addresses.find((a) => String(a._id) === req.params.addressId);
    if (!addr) throw Errors.notFound('Address not found');

    if (req.body.isDefault === true) {
      user.addresses.forEach((a) => {
        a.isDefault = false;
      });
    }
    Object.assign(addr, req.body);
    await user.save();
    res.json({ success: true, data: user.addresses });
  }),
);

// DELETE /api/v1/auth/me/addresses/:addressId
authRouter.delete(
  '/me/addresses/:addressId',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId);
    if (!user) throw Errors.notFound('User not found');
    const initialLen = user.addresses.length;
    user.addresses = user.addresses.filter((a) => String(a._id) !== req.params.addressId);
    if (user.addresses.length === initialLen) throw Errors.notFound('Address not found');
    if (user.addresses.length > 0 && !user.addresses.some((a) => a.isDefault)) {
      user.addresses[0].isDefault = true;
    }
    await user.save();
    res.json({ success: true, data: user.addresses });
  }),
);

// GET /api/v1/auth/me/data-export (DPDP Act 2023 compliance)
authRouter.get(
  '/me/data-export',
  authenticate,
  asyncHandler(async (req, res) => {
    const [user, orders, tickets] = await Promise.all([
      User.findById(req.auth!.userId).select('-fcmTokens').lean(),
      Order.find({ customerId: req.auth!.userId }).sort({ createdAt: -1 }).limit(200).lean(),
      SupportTicket.find({ customerId: req.auth!.userId }).lean(),
    ]);
    await recordAudit({ req, action: 'privacy.data_export', resource: 'user', resourceId: req.auth!.userId });
    res.json({ success: true, data: { exportedAt: new Date().toISOString(), user, orders, tickets } });
  }),
);

// DELETE /api/v1/auth/me (DPDP Act 2023 right to erasure / anonymization)
authRouter.delete(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.auth!.userId);
    if (!user) throw Errors.notFound('User not found');
    if (user.role !== 'customer') {
      throw Errors.forbidden('Staff accounts must be deactivated by a Super Admin');
    }
    user.isDeleted = true;
    user.isActive = false;
    user.deletedAt = new Date();
    user.name = 'Deleted User';
    user.phone = `deleted_${String(user._id)}`;
    user.email = undefined;
    user.addresses = [];
    user.fcmTokens = [];
    await user.save();
    await Session.updateMany({ userId: user._id }, { $set: { revokedAt: new Date() } });
    await recordAudit({ req, action: 'privacy.account_deleted', resource: 'user', resourceId: String(user._id) });
    res.json({ success: true, data: { deleted: true } });
  }),
);
