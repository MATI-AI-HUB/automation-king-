import crypto from 'node:crypto';
import type { AdminRoleName } from './types.ts';

const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

const VALID_ROLES = new Set<AdminRoleName>([
  'Editor-in-Chief',
  'Fact-Checker',
  'Broadcast Producer',
  'Field Reporter',
  'Compliance Auditor',
]);

function getSigningSecret(): Buffer {
  const raw =
    process.env.BVAI_STAFF_TOKEN?.trim() ||
    process.env.VAULT_ENCRYPTION_KEY?.trim() ||
    EPHEMERAL_SIGNING_KEY;
  return crypto.createHash('sha256').update(raw).digest();
}

export function isValidAdminRole(role: string): role is AdminRoleName {
  return VALID_ROLES.has(role as AdminRoleName);
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function hashStaffPasscode(passcode: string): { hashHex: string; saltHex: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { hashHex: derived, saltHex: salt };
}

export function verifyStaffPasscode(
  passcode: string,
  storedHashHex: string,
  storedSaltHex: string,
): boolean {
  if (!passcode || !storedHashHex || !storedSaltHex) return false;
  const derived = crypto.scryptSync(passcode, storedSaltHex, 64);
  const expected = Buffer.from(storedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface StaffSessionClaims {
  role: AdminRoleName;
  tenantId?: string;
  iat: number;
  exp: number;
}

export function issueStaffSessionToken(
  role: AdminRoleName,
  ttlMs = 8 * 60 * 60 * 1000,
  tenantId = 'banglarvoice-main',
): string {
  const now = Date.now();
  const claims: StaffSessionClaims = {
    role,
    tenantId,
    iat: now,
    exp: now + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyStaffSessionToken(
  token: string,
  expectedTenantId?: string,
): StaffSessionClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(payloadB64)
    .digest('base64url');

  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8'),
    ) as StaffSessionClaims;
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    if (!isValidAdminRole(parsed.role)) {
      return null;
    }
    if (
      expectedTenantId &&
      (parsed.tenantId ?? 'banglarvoice-main') !== expectedTenantId
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractBearerOrStaffToken(headers: {
  authorization?: string | string[];
  'x-bvai-staff-token'?: string | string[];
}): string | null {
  const directHeader = headers['x-bvai-staff-token'];
  if (typeof directHeader === 'string' && directHeader.trim()) {
    return directHeader.trim();
  }
  const auth = headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    const tok = auth.slice(7).trim();
    return tok || null;
  }
  return null;
}

const assistantQuotaMap = new Map<string, number[]>();
const ASSISTANT_QUOTA_MAX_KEYS = 5000;

export function checkAssistantRateLimit(
  clientKey: string,
  maxRequests = 5,
  windowMs = 15 * 60 * 1000,
): { allowed: boolean; remaining: number; resetInSec: number } {
  const now = Date.now();
  const windowStart = now - windowMs;

  if (assistantQuotaMap.size >= ASSISTANT_QUOTA_MAX_KEYS) {
    for (const [k, timestamps] of assistantQuotaMap.entries()) {
      const fresh = timestamps.filter((ts) => ts > windowStart);
      if (fresh.length === 0) {
        assistantQuotaMap.delete(k);
      } else {
        assistantQuotaMap.set(k, fresh);
      }
    }
    if (assistantQuotaMap.size >= ASSISTANT_QUOTA_MAX_KEYS) {
      const oldestKey = assistantQuotaMap.keys().next().value;
      if (oldestKey !== undefined) assistantQuotaMap.delete(oldestKey);
    }
  }

  const existing = (assistantQuotaMap.get(clientKey) ?? []).filter((ts) => ts > windowStart);

  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? now;
    const resetInSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    assistantQuotaMap.set(clientKey, existing);
    return { allowed: false, remaining: 0, resetInSec };
  }

  existing.push(now);
  assistantQuotaMap.set(clientKey, existing);
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.length),
    resetInSec: Math.ceil(windowMs / 1000),
  };
}
