import crypto from 'node:crypto';
import { ADMIN_SESSION_SECRET } from '../config.js';
import { UserModel, isMongoConnected, memoryUsers } from '../models/database.js';

const USER_TOKEN_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export function createUserToken(user) {
  const payload = Buffer.from(JSON.stringify({
    userId: user.id,
    role: user.role,
    scope: 'user',
    expiresAt: Date.now() + USER_TOKEN_LIFETIME_MS
  })).toString('base64url');
  const signature = crypto
    .createHmac('sha256', ADMIN_SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  return `${payload}.${signature}`;
}

export function getUserIdentity(req) {
  const token = req.headers['x-user-token'];
  if (typeof token !== 'string') return null;

  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;

  try {
    const expectedSignature = crypto
      .createHmac('sha256', ADMIN_SESSION_SECRET)
      .update(payload)
      .digest('base64url');
    const validSignature = signature.length === expectedSignature.length
      && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature));
    if (!validSignature) return null;

    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (
      session.scope !== 'user'
      || typeof session.userId !== 'string'
      || !session.userId
      || typeof session.expiresAt !== 'number'
      || session.expiresAt <= Date.now()
    ) return null;

    return { userId: session.userId, role: session.role };
  } catch {
    return null;
  }
}

export async function requireUser(req, res, next) {
  const identity = getUserIdentity(req);
  if (!identity) {
    return res.status(401).json({ error: 'A valid user sign-in is required.' });
  }

  try {
    const userExists = isMongoConnected
      ? await UserModel.exists({ id: identity.userId })
      : memoryUsers.some(user => user.id === identity.userId);
    if (!userExists) {
      return res.status(401).json({ error: 'This user account is no longer available.' });
    }

    req.userIdentity = identity;
    return next();
  } catch (error) {
    console.error('User session validation error:', error);
    return res.status(503).json({ error: 'User sign-in could not be validated.' });
  }
}
