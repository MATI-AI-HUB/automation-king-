import { resolveDbBackendMode } from './db.ts';
import { resolveObjectStorageConfig } from './objectStorage.ts';

/**
 * SaaS Multi-Tenancy Context & Honest Deployment Readiness Evaluator.
 */

export const DEFAULT_TENANT_ID = 'banglarvoice-main';

export interface TenantContext {
  tenantId: string;
  host: string;
  source: 'header' | 'host' | 'default';
}

export interface AndroidAssetLinksStatement {
  relation: ['delegate_permission/common.handle_all_urls'];
  target: {
    namespace: 'android_app';
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
}

export interface SaaSReadinessReport {
  architectureMode: 'single_tenant_production' | 'multi_tenant_ready';
  persistentCloudDbConfigured: boolean;
  durableObjectStorageConfigured: boolean;
  objectStorageBackend: string;
  vaultKeyPersistent: boolean;
  staffTokenConfigured: boolean;
  distributedQueueConfigured: boolean;
  androidAssetLinksConfigured: boolean;
  multiTenantRlsMigrationAvailable: boolean;
  remainingSaaSGaps: string[];
}

const TENANT_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,62}$/;
const SHA256_COLON_HEX_REGEX = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/**
 * Safely resolves the active tenant ID from `X-BVAI-Tenant-Id` header or Host header.
 * Defaults deterministically to `banglarvoice-main` for flagship operations.
 */
export function resolveTenantContext(headers: {
  'x-bvai-tenant-id'?: unknown;
  host?: unknown;
}): TenantContext {
  const rawHeaderTenant = String(headers['x-bvai-tenant-id'] ?? '')
    .trim()
    .toLowerCase();
  const host = String(headers.host ?? '')
    .trim()
    .toLowerCase()
    .split(':')[0] || 'banglarvoice24news.com';

  if (rawHeaderTenant && TENANT_ID_REGEX.test(rawHeaderTenant)) {
    return { tenantId: rawHeaderTenant, host, source: 'header' };
  }

  const singleTenantForced = process.env.SAAS_MULTITENANT_ENABLED?.trim().toLowerCase() === 'false';
  const cfgDefault = process.env.DEFAULT_TENANT_ID?.trim().toLowerCase();
  const fallbackTenant = cfgDefault && TENANT_ID_REGEX.test(cfgDefault) ? cfgDefault : DEFAULT_TENANT_ID;
  const isPlatformOrFlagshipHost =
    host === 'localhost' || host === '127.0.0.1' || host.endsWith('.run.app') ||
    host.endsWith('.onrender.com') || host.endsWith('.vercel.app') ||
    host === 'banglarvoice24news.com' || host === 'www.banglarvoice24news.com';
  if (host && !singleTenantForced && !isPlatformOrFlagshipHost) {
    const derived = host.split('.')[0].replace(/[^a-z0-9_-]/g, '-').slice(0, 48);
    if (TENANT_ID_REGEX.test(derived)) return { tenantId: derived, host, source: 'host' };
  }
  return { tenantId: fallbackTenant, host, source: 'default' };
}

export const ANDROID_APP_PACKAGES = [
  'com.banglarvoice.reader',
  'com.banglarvoice.reporter',
  'com.banglarvoice.studio',
  'com.banglarvoice.admin',
  'com.banglarvoice.tv',
] as const;

/**
 * Parses comma-separated SHA-256 certificate fingerprints for Android Digital Asset Links.
 */
export function parseAndroidSha256Fingerprints(
  rawValue: string | undefined = process.env.ANDROID_SHA256_FINGERPRINTS,
): string[] {
  if (!rawValue) return [];
  return rawValue
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => SHA256_COLON_HEX_REGEX.test(s));
}

/**
 * Builds the `/.well-known/assetlinks.json` payload required for Android `autoVerify="true"` HTTPS App Links.
 */
export function buildAndroidAssetLinksPayload(
  fingerprints: string[] = parseAndroidSha256Fingerprints(),
): AndroidAssetLinksStatement[] {
  if (fingerprints.length === 0) return [];
  return ANDROID_APP_PACKAGES.map((pkg) => ({
    relation: ['delegate_permission/common.handle_all_urls'],
    target: {
      namespace: 'android_app',
      package_name: pkg,
      sha256_cert_fingerprints: fingerprints,
    },
  }));
}

/**
 * Computes an honest, live architectural readiness matrix across SaaS infrastructure dimensions.
 */
export function getSaaSReadinessReport(
  env: NodeJS.ProcessEnv = process.env,
): SaaSReadinessReport {
  const dbMode = resolveDbBackendMode(env);
  const persistentCloudDbConfigured = dbMode !== 'sqlite_local';
  const objCfg = resolveObjectStorageConfig(env);
  const vaultKey = env.VAULT_ENCRYPTION_KEY?.trim() ?? '';
  const vaultKeyPersistent = vaultKey.length >= 8;
  const staffTokenConfigured = Boolean(env.BVAI_STAFF_TOKEN?.trim());
  const distributedQueueConfigured = Boolean(
    env.REDIS_QUEUE_URL?.trim() || env.QSTASH_TOKEN?.trim(),
  );
  const androidAssetLinksConfigured = parseAndroidSha256Fingerprints(
    env.ANDROID_SHA256_FINGERPRINTS,
  ).length > 0;

  const remainingSaaSGaps: string[] = [];
  if (!persistentCloudDbConfigured) {
    remainingSaaSGaps.push('Set DATABASE_URL or SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY for durable Postgres persistence.');
  }
  if (!objCfg.configured) {
    remainingSaaSGaps.push('Set S3/Cloudflare R2 credentials or Supabase Storage bucket for durable MP4/PNG/WAV assets.');
  }
  if (!vaultKeyPersistent) {
    remainingSaaSGaps.push('Set VAULT_ENCRYPTION_KEY (>= 8 chars) so encrypted Admin Vault secrets survive container restarts.');
  }
  if (!staffTokenConfigured) {
    remainingSaaSGaps.push('Set BVAI_STAFF_TOKEN in server environment for deterministic headless CI/API auth.');
  }
  if (!distributedQueueConfigured) {
    remainingSaaSGaps.push('Autopilot runs in-process (setInterval); add Redis/BullMQ or QStash worker before scaling >1 replica.');
  }
  if (!androidAssetLinksConfigured) {
    remainingSaaSGaps.push('Set ANDROID_SHA256_FINGERPRINTS so /.well-known/assetlinks.json verifies Android APK deep links.');
  }

  return {
    architectureMode:
      env.SAAS_MULTITENANT_ENABLED?.trim().toLowerCase() === 'true'
        ? 'multi_tenant_ready'
        : 'single_tenant_production',
    persistentCloudDbConfigured,
    durableObjectStorageConfigured: objCfg.configured,
    objectStorageBackend: objCfg.backend,
    vaultKeyPersistent,
    staffTokenConfigured,
    distributedQueueConfigured,
    androidAssetLinksConfigured,
    multiTenantRlsMigrationAvailable: true,
    remainingSaaSGaps,
  };
}
