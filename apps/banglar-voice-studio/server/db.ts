import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import type { CloudErrorEntry, DbBackendMode } from './types.ts';

export const DEFAULT_DB_TENANT_ID = 'banglarvoice-main';

export const ALLOWED_CLOUD_TABLES = new Set([
  'tenants',
  'tenant_memberships',
  'tenant_usage_metering',
  'articles',
  'videos',
  'epaper_editions',
  'newsletter_subscribers',
  'field_submissions',
  'admin_rbac_roles',
  'admin_kill_switches',
  'compliance_audit_logs',
  'ai_provider_keys',
  'social_publish_logs',
  'episodic_memory',
  'semantic_entities',
  'visual_phash_memory',
  'broadcast_packages',
  'scheduler_config',
  'scheduler_logs',
  'staff_auth_config',
  'video_slots',
]);

const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const TENANT_ID_REGEX = /^[a-z0-9][a-z0-9_-]{1,62}$/;
const IDENTIFIER_REGEX = /^[a-z_][a-z0-9_]*$/;

const EPHEMERAL_VAULT_KEY = crypto.randomBytes(32);
let warnedEphemeralVaultKey = false;

function getVaultKeyBuffer(): Buffer {
  const configured = process.env.VAULT_ENCRYPTION_KEY?.trim();
  if (configured && configured.length >= 8) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  if (process.env.NODE_ENV === 'production' && !warnedEphemeralVaultKey) {
    warnedEphemeralVaultKey = true;
    console.error(
      '[SECURITY][db] VAULT_ENCRYPTION_KEY is missing or < 8 chars in production; using ephemeral key (saved Admin Vault secrets will NOT survive restarts).',
    );
  }
  return EPHEMERAL_VAULT_KEY;
}

export function normalizeCloudTenantId(tenantId?: string): string {
  if (!tenantId || !tenantId.trim()) {
    return DEFAULT_DB_TENANT_ID;
  }
  const normalized = tenantId.trim().toLowerCase();
  if (!TENANT_ID_REGEX.test(normalized)) {
    throw new Error(`Invalid tenant_id "${tenantId}".`);
  }
  return normalized;
}

export function getTenantKeyColumnForTable(table: string): 'id' | 'tenant_id' {
  return table === 'tenants' ? 'id' : 'tenant_id';
}

export function isValidYoutubeVideoId(id: string): boolean {
  return YOUTUBE_ID_REGEX.test(id.trim());
}

export function encryptVaultSecret(plaintext: string): {
  encryptedKeyB64: string;
  ivB64: string;
  authTagB64: string;
  keyHint: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKeyBuffer(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const trimmed = plaintext.trim();
  const keyHint =
    trimmed.length >= 8
      ? `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
      : '••••••';

  return {
    encryptedKeyB64: encrypted.toString('base64'),
    ivB64: iv.toString('base64'),
    authTagB64: authTag.toString('base64'),
    keyHint,
  };
}

export function decryptVaultSecret(payload: {
  encryptedKeyB64: string;
  ivB64: string;
  authTagB64: string;
}): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getVaultKeyBuffer(),
    Buffer.from(payload.ivB64, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(payload.authTagB64, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(payload.encryptedKeyB64, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function resolveDbBackendMode(env: NodeJS.ProcessEnv = process.env): DbBackendMode {
  if (
    env.SUPABASE_URL &&
    env.SUPABASE_URL.trim().length > 0 &&
    env.SUPABASE_SERVICE_ROLE_KEY &&
    env.SUPABASE_SERVICE_ROLE_KEY.trim().length > 0
  ) {
    return 'supabase_rest';
  }
  if (!pgFallbackToRest && env.DATABASE_URL && env.DATABASE_URL.trim().length > 0) {
    return 'postgres';
  }
  return 'sqlite_local';
}

const MAX_CLOUD_ERRORS = 25;
let pgPool: Pool | null = null;
let cloudReady = false;
let pgFallbackToRest = false;
let lastCloudError: string | null = null;
let mirroredWritesCount = 0;
let lastMirroredAtUtc: string | null = null;
const recentCloudErrors: CloudErrorEntry[] = [];

function recordCloudError(
  table: string,
  operation: CloudErrorEntry['operation'],
  err: unknown,
): void {
  const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown cloud DB error');
  const safeMessage = rawMessage
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/postgres(?:ql)?:\/\/[^@\s]+@/gi, 'postgres://[REDACTED]@')
    .slice(0, 240);
  lastCloudError = `[${operation}:${table}] ${safeMessage}`;
  recentCloudErrors.unshift({
    table,
    operation,
    message: safeMessage,
    atUtc: new Date().toISOString(),
  });
  if (recentCloudErrors.length > MAX_CLOUD_ERRORS) {
    recentCloudErrors.length = MAX_CLOUD_ERRORS;
  }
  console.warn(`[db:cloud-error] ${lastCloudError}`);
}

function markCloudWriteSuccess(): void {
  cloudReady = true;
  mirroredWritesCount += 1;
  lastMirroredAtUtc = new Date().toISOString();
}

/**
 * Postgres schema that holds the studio tables. Defaults to "public".
 * Set DB_SCHEMA=studio to keep these tables isolated from other apps that share
 * the same database. Names are fully qualified (not search_path based) so this also
 * works through Supabase's transaction pooler.
 */
function pgSchema(): string {
  const raw = 'public';
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(raw)) {
    throw new Error('DB_SCHEMA must be a lowercase SQL identifier (letters, digits, underscore).');
  }
  return raw;
}

function getPgPool(): Pool | null {
  if (resolveDbBackendMode() !== 'postgres') return null;
  if (!pgPool) {
    const connStr = process.env.DATABASE_URL!.trim();
    const needsSsl = !/localhost|127\.0\.0\.1/.test(connStr);
    pgPool = new Pool({
      connectionString: connStr,
      max: 8,
      idleTimeoutMillis: 30_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pgPool;
}

/**
 * Executes a PostgreSQL callback inside a transaction with `app.current_tenant_id`
 * scoped strictly via `set_config(..., true)` so Row-Level Security policies apply cleanly.
 */
async function withTenantPgTransaction<T>(
  pool: Pool,
  tenantId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export function parseConflictColumns(conflictColumn: string): string[] {
  const cols = conflictColumn
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cols.length === 0) {
    throw new Error(`Invalid conflict column: ${conflictColumn}`);
  }
  for (const col of cols) {
    if (!IDENTIFIER_REGEX.test(col)) {
      throw new Error(`Invalid conflict column: ${col}`);
    }
  }
  return cols;
}

export function buildTenantScopedRow(
  table: string,
  row: Record<string, unknown>,
  tenantId: string,
): Record<string, unknown> {
  const safeTenantId = normalizeCloudTenantId(tenantId);
  if (table === 'tenants') {
    return { ...row, id: safeTenantId };
  }
  return { ...row, tenant_id: safeTenantId };
}

export function getCloudBridgeStatus(): {
  mode: DbBackendMode;
  cloudConfigured: boolean;
  cloudReady: boolean;
  lastError: string | null;
  recentErrors: CloudErrorEntry[];
  mirroredWritesCount: number;
  lastMirroredAtUtc: string | null;
} {
  const mode = resolveDbBackendMode();
  return {
    mode,
    cloudConfigured: mode !== 'sqlite_local',
    cloudReady: mode === 'sqlite_local' ? true : cloudReady,
    lastError: lastCloudError,
    recentErrors: [...recentCloudErrors],
    mirroredWritesCount,
    lastMirroredAtUtc,
  };
}

export async function initializeCloudDatabase(): Promise<DbBackendMode> {
  const mode = resolveDbBackendMode();
  if (mode === 'postgres') {
    const pool = getPgPool();
    if (pool) {
      try {
        const activeSchema = pgSchema();
        const runLegacyPublicDdl = activeSchema === 'public' || process.env.RUN_LEGACY_PUBLIC_SCHEMA_INIT?.trim().toLowerCase() === 'true';
        if (runLegacyPublicDdl) {
          for (const f of ['supabase/schema.sql', 'supabase/saas_multitenant_migration.sql']) {
            const p = path.resolve(process.cwd(), f);
            if (fs.existsSync(p)) await pool.query(fs.readFileSync(p, 'utf8'));
          }
        } else {
          await pool.query(`SELECT 1 FROM ${activeSchema}.articles LIMIT 1`);
        }
        cloudReady = true;
        lastCloudError = null;
      } catch (err) {
        cloudReady = false;
        recordCloudError('schema', 'init', err);
      }
    }
  } else if (mode === 'supabase_rest') {
    try {
      const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
      const res = await fetch(`${baseUrl}/rest/v1/articles?select=id,tenant_id&limit=1`, {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Accept-Profile': pgSchema(),
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        throw new Error(`Supabase REST status ${res.status}`);
      }
      cloudReady = true;
      lastCloudError = null;
    } catch (err) {
      cloudReady = false;
      recordCloudError('articles', 'init', err);
      if (process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) {
        pgFallbackToRest = true;
        cloudReady = true;
        return 'supabase_rest';
      }
    }
  } else {
    cloudReady = true;
    lastCloudError = null;
  }
  return mode;
}

export async function mirrorUpsertToCloud(
  table: string,
  conflictColumn: string,
  row: Record<string, unknown>,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Promise<void> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return;
  if (!ALLOWED_CLOUD_TABLES.has(table)) {
    throw new Error(`Unsupported cloud table: ${table}`);
  }
  const safeTenantId = normalizeCloudTenantId(tenantId);
  const conflictCols = parseConflictColumns(conflictColumn);
  const scopedRow = buildTenantScopedRow(table, row, safeTenantId);

  const columns = Object.keys(scopedRow);
  for (const col of columns) {
    if (!IDENTIFIER_REGEX.test(col)) {
      throw new Error(`Invalid column identifier: ${col}`);
    }
  }

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return;
    const conflictSet = new Set(conflictCols);
    const values = columns.map((c) => {
      const val = scopedRow[c];
      if (val !== null && typeof val === "object") {
        return JSON.stringify(val);
      }
      return val;
    });
    const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
    const updates = columns
      .filter((c) => !conflictSet.has(c) && !(table === 'videos' && conflictSet.has('youtube_id') && c === 'id'))
      .map((c) => `${c} = EXCLUDED.${c}`)
      .join(', ');

    const sql = updates
      ? `INSERT INTO ${pgSchema()}.${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictCols.join(', ')}) DO UPDATE SET ${updates}`
      : `INSERT INTO ${pgSchema()}.${table} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT (${conflictCols.join(', ')}) DO NOTHING`;

    try {
      await withTenantPgTransaction(pool, safeTenantId, (client) =>
        client.query(sql, values),
      );
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'upsert', err);
    }
    return;
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const res = await fetch(
        `${baseUrl}/rest/v1/${table}?on_conflict=${encodeURIComponent(conflictCols.join(','))}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Profile': pgSchema(),
            Prefer: 'resolution=merge-duplicates,return=minimal',
          },
          body: JSON.stringify(scopedRow),
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        // Cross-worker video insert already owns a different UUID for this youtube_id: update in place without overwriting id.
        if (
          table === 'videos' &&
          (res.status === 409 || errBody.includes('23505') || errBody.includes('23503')) &&
          typeof scopedRow.youtube_id === 'string' &&
          scopedRow.youtube_id.trim()
        ) {
          const { id: _ignoreId, ...patchBody } = scopedRow;
          const patchRes = await fetch(
            `${baseUrl}/rest/v1/${table}?youtube_id=eq.${encodeURIComponent(scopedRow.youtube_id)}`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                apikey: serviceKey,
                Authorization: `Bearer ${serviceKey}`,
                'Content-Profile': pgSchema(),
                Prefer: 'return=minimal',
              },
              body: JSON.stringify(patchBody),
              signal: AbortSignal.timeout(6000),
            },
          );
          if (patchRes.ok) {
            markCloudWriteSuccess();
            return;
          }
        }
        const hint = errBody.includes('PGRST204')
          ? ' [Run migration 20261225000001_sync_videos_schema_cache.sql + NOTIFY pgrst, reload schema]'
          : '';
        throw new Error(`Supabase upsert ${table} failed (${res.status}): ${errBody.slice(0, 120)}${hint}`);
      }
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'upsert', err);
    }
  }
}

export async function mirrorInsertToCloud(
  table: string,
  row: Record<string, unknown>,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Promise<void> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return;
  if (!ALLOWED_CLOUD_TABLES.has(table)) {
    throw new Error(`Unsupported cloud table: ${table}`);
  }
  const safeTenantId = normalizeCloudTenantId(tenantId);
  const scopedRow = buildTenantScopedRow(table, row, safeTenantId);

  const columns = Object.keys(scopedRow);
  for (const col of columns) {
    if (!IDENTIFIER_REGEX.test(col)) {
      throw new Error(`Invalid column identifier: ${col}`);
    }
  }

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return;
    const values = columns.map((c) => {
      const val = scopedRow[c];
      if (val !== null && typeof val === "object") {
        return JSON.stringify(val);
      }
      return val;
    });
    const placeholders = columns.map((_, idx) => `$${idx + 1}`).join(', ');
    try {
      await withTenantPgTransaction(pool, safeTenantId, (client) =>
        client.query(
          `INSERT INTO ${pgSchema()}.${table} (${columns.join(', ')}) VALUES (${placeholders})`,
          values,
        ),
      );
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'insert', err);
    }
    return;
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const res = await fetch(`${baseUrl}/rest/v1/${table}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Profile': pgSchema(),
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(scopedRow),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        throw new Error(`Supabase insert ${table} failed (${res.status}): ${errBody.slice(0, 120)}`);
      }
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'insert', err);
    }
  }
}

export async function mirrorDeleteFromCloud(
  table: string,
  column: string,
  value: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Promise<void> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return;
  if (!ALLOWED_CLOUD_TABLES.has(table) || !IDENTIFIER_REGEX.test(column)) {
    return;
  }
  const safeTenantId = normalizeCloudTenantId(tenantId);
  const tenantCol = getTenantKeyColumnForTable(table);

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return;
    try {
      await withTenantPgTransaction(pool, safeTenantId, (client) =>
        client.query(
          `DELETE FROM ${pgSchema()}.${table} WHERE ${column} = $1 AND ${tenantCol} = $2`,
          [value, safeTenantId],
        ),
      );
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'delete', err);
    }
    return;
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const res = await fetch(
        `${baseUrl}/rest/v1/${table}?${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}&${tenantCol}=eq.${encodeURIComponent(safeTenantId)}`,
        {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Profile': pgSchema(),
          },
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!res.ok) {
        throw new Error(`Supabase delete ${table} failed (${res.status})`);
      }
      markCloudWriteSuccess();
    } catch (err) {
      recordCloudError(table, 'delete', err);
    }
  }
}

export async function fetchTableRowsFromCloud<T extends Record<string, unknown>>(
  table: string,
  limit = 100,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Promise<T[] | null> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return null;
  if (!ALLOWED_CLOUD_TABLES.has(table)) return null;
  const safeTenantId = normalizeCloudTenantId(tenantId);
  const tenantCol = getTenantKeyColumnForTable(table);

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return null;
    try {
      const orderBy =
        table === 'scheduler_logs'
          ? ' ORDER BY created_at_utc DESC'
          : table === 'articles'
            ? " AND status = 'published' ORDER BY published_at DESC NULLS LAST, created_at DESC"
            : '';
      const result = await withTenantPgTransaction(pool, safeTenantId, (client) =>
        client.query(
          `SELECT * FROM ${pgSchema()}.${table} WHERE ${tenantCol} = $1${orderBy} LIMIT $2`,
          [safeTenantId, limit],
        ),
      );
      if (result.rows.length === 0 && table === "articles" && safeTenantId === DEFAULT_DB_TENANT_ID) {
        const fallbackRes = await pool.query(
          `SELECT * FROM ${pgSchema()}.articles WHERE status = 'published' ORDER BY published_at DESC NULLS LAST, created_at DESC LIMIT $1`,
          [limit],
        );
        return fallbackRes.rows as T[];
      }
      return result.rows as T[];
    } catch (err) {
      recordCloudError(table, 'select', err);
      return null;
    }
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const orderBy =
        table === 'scheduler_logs'
          ? '&order=created_at_utc.desc'
          : table === 'articles'
            ? '&status=eq.published&order=published_at.desc.nullslast,created_at.desc'
            : '';
      const res = await fetch(
        `${baseUrl}/rest/v1/${table}?select=*&${tenantCol}=eq.${encodeURIComponent(safeTenantId)}${orderBy}&limit=${limit}`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Accept-Profile': pgSchema(),
          },
          signal: AbortSignal.timeout(6000),
        },
      );
      if (!res.ok) {
        throw new Error(`Supabase select ${table} failed (${res.status})`);
      }
      const rows = (await res.json()) as T[];
      if (rows.length === 0 && table === "articles" && safeTenantId === DEFAULT_DB_TENANT_ID) {
        const fbRes = await fetch(
          `${baseUrl}/rest/v1/articles?select=*&status=eq.published&order=published_at.desc.nullslast,created_at.desc&limit=${limit}`,
          {
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              "Accept-Profile": pgSchema(),
            },
            signal: AbortSignal.timeout(6000),
          },
        );
        if (fbRes.ok) return (await fbRes.json()) as T[];
      }
      return rows;
    } catch (err) {
      recordCloudError(table, 'select', err);
      return null;
    }
  }

  return null;
}

export async function claimVideoSlotInCloud(params: {
  slotDateBdt: string;
  slotIndex: number;
  slotTimeBdt: string;
}): Promise<boolean> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return true;
  if (params.slotIndex < 1 || params.slotIndex > 10) return false;

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return false;
    try {
      const res = await pool.query(
        `INSERT INTO ${pgSchema()}.video_slots (slot_date_bdt, slot_index, slot_time_bdt, status)
         VALUES ($1, $2, $3, 'rendering')
         ON CONFLICT (slot_date_bdt, slot_index) DO NOTHING
         RETURNING slot_date_bdt, slot_index`,
        [params.slotDateBdt, params.slotIndex, params.slotTimeBdt],
      );
      return (res.rowCount ?? 0) > 0;
    } catch (err) {
      recordCloudError('video_slots', 'upsert', err);
      return false;
    }
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const res = await fetch(`${baseUrl}/rest/v1/video_slots?on_conflict=slot_date_bdt,slot_index`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          'Content-Profile': pgSchema(),
          'Accept-Profile': pgSchema(),
          Prefer: 'resolution=ignore-duplicates,return=representation',
        },
        body: JSON.stringify({
          slot_date_bdt: params.slotDateBdt,
          slot_index: params.slotIndex,
          slot_time_bdt: params.slotTimeBdt,
          status: 'rendering',
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) {
        if (res.status === 409) return false;
        throw new Error(`Supabase video_slots claim failed (${res.status})`);
      }
      const rows = (await res.json()) as unknown[];
      return Array.isArray(rows) && rows.length > 0;
    } catch (err) {
      recordCloudError('video_slots', 'upsert', err);
      return false;
    }
  }

  return false;
}

export async function updateVideoSlotInCloud(params: {
  slotDateBdt: string;
  slotIndex: number;
  status: 'published' | 'failed';
  youtubeId?: string | null;
}): Promise<void> {
  const mode = resolveDbBackendMode();
  if (mode === 'sqlite_local') return;
  const safeYtId =
    params.youtubeId && isValidYoutubeVideoId(params.youtubeId)
      ? params.youtubeId.trim()
      : null;

  if (mode === 'postgres') {
    const pool = getPgPool();
    if (!pool) return;
    try {
      await pool.query(
        `UPDATE ${pgSchema()}.video_slots
         SET status = $1, youtube_id = COALESCE($2, youtube_id)
         WHERE slot_date_bdt = $3 AND slot_index = $4`,
        [params.status, safeYtId, params.slotDateBdt, params.slotIndex],
      );
    } catch (err) {
      recordCloudError('video_slots', 'upsert', err);
    }
    return;
  }

  if (mode === 'supabase_rest') {
    const baseUrl = process.env.SUPABASE_URL!.trim().replace(/\/+$/, '');
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
    try {
      const url =
        `${baseUrl}/rest/v1/video_slots?slot_date_bdt=eq.${encodeURIComponent(params.slotDateBdt)}` +
        `&slot_index=eq.${encodeURIComponent(String(params.slotIndex))}`;
      await fetch(url, {
        method: 'PATCH',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          'Content-Profile': pgSchema(),
        },
        body: JSON.stringify({
          status: params.status,
          ...(safeYtId ? { youtube_id: safeYtId } : {}),
        }),
        signal: AbortSignal.timeout(6000),
      });
    } catch (err) {
      recordCloudError('video_slots', 'upsert', err);
    }
  }
}
