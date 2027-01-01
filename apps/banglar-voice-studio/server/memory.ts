function parseParagraphsField(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((x) => String(x ?? '').trim()).filter(Boolean);
    } catch {
      return raw.split(/\n+/).map((x) => x.trim()).filter(Boolean);
    }
  }
  return [];
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_DB_TENANT_ID,
  decryptVaultSecret,
  encryptVaultSecret,
  fetchTableRowsFromCloud,
  initializeCloudDatabase,
  isValidYoutubeVideoId,
  mirrorDeleteFromCloud,
  mirrorInsertToCloud,
  mirrorUpsertToCloud,
  normalizeCloudTenantId,
} from './db.ts';
import {
  computeJaccardOverlap,
  getBdtTimestamp,
  hammingDistanceHex64,
} from './memoryUtils.ts';
import { DEFAULT_SEMANTIC_ENTITIES } from './normalizerCore.ts';
import { DEFAULT_RBAC_ROLES } from './policyGate.ts';
import type {
  AdminRoleName,
  AgentAutonomyTier,
  AiAgentConfigRecord,
  AiAgentRunRecord,
  AiProviderKeyMetadata,
  BroadcastPackageRecord,
  CadenceType,
  ChannelCircuitBreakerRecord,
  CircuitBreakerChannel,
  CircuitBreakerState,
  ComplianceAuditLogRecord,
  DbBackendMode,
  EpaperEditionRecord,
  FieldSubmissionRecord,
  KillSwitchKey,
  KillSwitchRecord,
  MandatoryScreenLabelBn,
  NewsletterSubscriberRecord,
  PublicArticleRecord,
  RbacRoleRecord,
  SocialPublishLogRecord,
  VideoQuotaStatusRecord,
  VisualType,
  YouTubeBroadcastStatus,
  YouTubeLiveStateRecord,
  YouTubeVideoRecord,
} from './types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const MEDIA_DIR = path.join(DATA_DIR, 'media');
const DB_PATH = path.join(DATA_DIR, 'bvai_newsroom.db');

fs.mkdirSync(MEDIA_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const STARTER_ARTICLE_IDS = [
  'dhaka-metro-corridor-2026',
  'geneva-digital-trade-2026',
  'edge-ai-bangla-newsroom-2026',
  'chittagong-port-record-2026',
] as const;
const DEMO_YOUTUBE_VIDEO_IDS = [
  'M7lc1UVf-VE',
  'aqz-KE-bpKQ',
  'YE7VzlLtp-4',
  'LXb3EKWsInQ',
] as const;
const DEMO_YOUTUBE_VIDEO_ID_SET = new Set<string>(DEMO_YOUTUBE_VIDEO_IDS);

function tableExists(tableName: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`)
    .get(tableName) as { name?: string } | undefined;
  return Boolean(row?.name);
}

function tableHasColumn(tableName: string, columnName: string): boolean {
  if (!tableExists(tableName)) return false;
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return cols.some((c) => c.name === columnName);
}

function createFreshMultiTenantSqliteSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      brand_name_bn TEXT NOT NULL,
      primary_domain TEXT,
      plan_tier TEXT NOT NULL DEFAULT 'flagship',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS episodic_memory (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      dedup_hash TEXT NOT NULL,
      topic_normalized TEXT NOT NULL,
      headline_bn TEXT NOT NULL,
      summary_bn TEXT NOT NULL,
      cadence_type TEXT NOT NULL,
      published_at_utc INTEGER NOT NULL,
      UNIQUE (tenant_id, dedup_hash)
    );

    CREATE TABLE IF NOT EXISTS semantic_entities (
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      entity_key TEXT NOT NULL,
      canonical_bn TEXT NOT NULL,
      phonetic_bn TEXT NOT NULL,
      category TEXT NOT NULL,
      updated_at_utc INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, entity_key)
    );

    CREATE TABLE IF NOT EXISTS visual_phash_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      phash_hex TEXT NOT NULL,
      source_url TEXT NOT NULL,
      source_platform TEXT NOT NULL,
      tasl_credit TEXT NOT NULL,
      used_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS broadcast_packages (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      topic_query TEXT NOT NULL,
      contract_json TEXT NOT NULL,
      card_image_path TEXT NOT NULL,
      audio_path TEXT,
      video_path TEXT,
      tts_engine_used TEXT NOT NULL,
      audio_duration_sec REAL NOT NULL,
      phash_hex TEXT NOT NULL,
      verification_notes_json TEXT NOT NULL,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduler_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      slot_bdt TEXT NOT NULL,
      cadence_type TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduler_config (
      tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
      autopilot_enabled INTEGER NOT NULL DEFAULT 0,
      last_article_run_utc INTEGER NOT NULL DEFAULT 0,
      last_video_slot_bdt TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS field_submissions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      reporter_name TEXT NOT NULL,
      location_bn TEXT NOT NULL,
      headline_bn TEXT NOT NULL,
      summary_bn TEXT NOT NULL,
      source_citation TEXT NOT NULL,
      visual_type TEXT NOT NULL,
      mandatory_screen_label_bn TEXT,
      license_verified INTEGER NOT NULL,
      license_proof_url TEXT NOT NULL,
      tasl_credit TEXT NOT NULL,
      exif_verified INTEGER NOT NULL,
      exif_summary TEXT NOT NULL,
      c2pa_status TEXT NOT NULL,
      phash_hex TEXT NOT NULL,
      image_preview_url TEXT NOT NULL,
      policy_passed INTEGER NOT NULL,
      policy_violations_json TEXT NOT NULL,
      review_status TEXT NOT NULL DEFAULT 'pending_human_approval',
      reviewed_by_role TEXT,
      reviewed_at_utc INTEGER,
      review_note TEXT,
      ai_missing_fields_json TEXT NOT NULL DEFAULT '[]',
      ai_feedback_bn TEXT,
      ai_score INTEGER,
      needs_info_at_utc INTEGER,
      supabase_report_id TEXT,
      requires_authority_approval INTEGER NOT NULL DEFAULT 0,
      media_kind TEXT NOT NULL DEFAULT 'image',
      video_url TEXT,
      video_storage_path TEXT,
      video_mime_type TEXT,
      video_size_bytes INTEGER,
      video_duration_sec INTEGER,
      is_breaking INTEGER NOT NULL DEFAULT 0,
      parent_ref TEXT,
      update_seq INTEGER NOT NULL DEFAULT 1,
      public_media_url TEXT,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_rbac_roles (
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      role_name TEXT NOT NULL,
      label_bn TEXT NOT NULL,
      can_submit_field INTEGER NOT NULL,
      can_verify_forensics INTEGER NOT NULL,
      can_produce_studio INTEGER NOT NULL,
      can_air_tv INTEGER NOT NULL,
      can_toggle_kill_switch INTEGER NOT NULL,
      description TEXT NOT NULL,
      PRIMARY KEY (tenant_id, role_name)
    );

    CREATE TABLE IF NOT EXISTS admin_kill_switches (
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      switch_key TEXT NOT NULL,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      updated_by_role TEXT NOT NULL,
      updated_at_utc INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, switch_key)
    );

    CREATE TABLE IF NOT EXISTS compliance_audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      actor_role TEXT NOT NULL,
      surface TEXT NOT NULL,
      action TEXT NOT NULL,
      outcome TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS articles (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      slug TEXT NOT NULL,
      category TEXT NOT NULL,
      headline_bn TEXT NOT NULL,
      deck_bn TEXT NOT NULL,
      body_paragraphs_json TEXT NOT NULL,
      title_en TEXT,
      deck_en TEXT,
      content_en TEXT,
      image_url TEXT NOT NULL,
      image_alt TEXT NOT NULL,
      caption_bn TEXT NOT NULL,
      photo_credit TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL,
      image_width INTEGER NOT NULL DEFAULT 1280,
      image_height INTEGER NOT NULL DEFAULT 720,
      published_label TEXT NOT NULL,
      read_minutes TEXT NOT NULL,
      audio_duration_sec INTEGER NOT NULL DEFAULT 60,
      audio_duration_label TEXT NOT NULL,
      anchor_script_bn TEXT NOT NULL,
      source_name TEXT NOT NULL,
      source_url TEXT NOT NULL,
      is_breaking INTEGER NOT NULL DEFAULT 0,
      audio_url TEXT,
      screen_label_bn TEXT,
      created_at_utc INTEGER NOT NULL,
      UNIQUE (tenant_id, slug)
    );

    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      youtube_video_id TEXT NOT NULL,
      title_bn TEXT NOT NULL,
      category TEXT NOT NULL,
      duration_label TEXT NOT NULL,
      screen_label_bn TEXT NOT NULL,
      tasl_credit TEXT NOT NULL,
      published_at_label TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_featured INTEGER NOT NULL DEFAULT 1,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS video_slots (
      slot_date_bdt TEXT NOT NULL,
      slot_index INTEGER NOT NULL CHECK (slot_index BETWEEN 1 AND 10),
      slot_time_bdt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'locked',
      locked_at INTEGER NOT NULL,
      youtube_id TEXT,
      PRIMARY KEY (slot_date_bdt, slot_index)
    );

    CREATE TABLE IF NOT EXISTS epaper_editions (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      edition_date TEXT NOT NULL,
      edition_label_bn TEXT NOT NULL,
      lead_headline_bn TEXT NOT NULL,
      lead_summary_bn TEXT NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 8,
      sections_json TEXT NOT NULL,
      cover_image_url TEXT NOT NULL,
      tasl_credit TEXT NOT NULL,
      created_at_utc INTEGER NOT NULL,
      UNIQUE (tenant_id, edition_date)
    );

    CREATE TABLE IF NOT EXISTS newsletter_subscribers (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      preferred_edition TEXT NOT NULL DEFAULT 'daily_morning_bn',
      subscribed_at_utc INTEGER NOT NULL,
      UNIQUE (tenant_id, email)
    );

    CREATE TABLE IF NOT EXISTS ai_provider_keys (
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      provider_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      encrypted_key_b64 TEXT NOT NULL,
      iv_b64 TEXT NOT NULL,
      auth_tag_b64 TEXT NOT NULL,
      key_hint TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by_role TEXT NOT NULL,
      updated_at_utc INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, provider_id)
    );

    CREATE TABLE IF NOT EXISTS social_publish_logs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      package_id TEXT NOT NULL,
      channel TEXT NOT NULL,
      status TEXT NOT NULL,
      external_ref TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL,
      created_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_auth_config (
      tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
      passcode_hash TEXT NOT NULL,
      passcode_salt TEXT NOT NULL,
      claimed_by_role TEXT NOT NULL,
      claimed_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ai_agent_config (
      tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
      autonomy_tier TEXT NOT NULL DEFAULT 'assisted_hitl',
      fast_track_min_score INTEGER NOT NULL DEFAULT 92,
      max_retry_attempts INTEGER NOT NULL DEFAULT 3,
      updated_by_role TEXT NOT NULL DEFAULT 'system',
      updated_at_utc INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS channel_circuit_breakers (
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      channel TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'closed',
      failure_count INTEGER NOT NULL DEFAULT 0,
      failure_threshold INTEGER NOT NULL DEFAULT 3,
      cooldown_seconds INTEGER NOT NULL DEFAULT 300,
      opened_until_utc INTEGER,
      last_error TEXT,
      updated_at_utc INTEGER NOT NULL,
      PRIMARY KEY (tenant_id, channel)
    );

    CREATE TABLE IF NOT EXISTS ai_agent_runs (
      id TEXT PRIMARY KEY,
      tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      idempotency_key TEXT NOT NULL,
      submission_id TEXT,
      decision TEXT NOT NULL,
      status TEXT NOT NULL,
      attempt_count INTEGER NOT NULL DEFAULT 1,
      channels_json TEXT NOT NULL DEFAULT '[]',
      last_error TEXT,
      created_at_utc INTEGER NOT NULL,
      UNIQUE (tenant_id, idempotency_key)
    );

    CREATE TABLE IF NOT EXISTS youtube_live_state (
      tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
      youtube_live_video_id TEXT NOT NULL,
      youtube_broadcast_status TEXT NOT NULL DEFAULT 'upcoming',
      is_live_now INTEGER NOT NULL DEFAULT 0,
      vod_url TEXT,
      title_bn TEXT NOT NULL DEFAULT '',
      article_id TEXT,
      thumbnail_url TEXT,
      updated_at_utc TEXT NOT NULL
    );
  `);
}

function migrateLegacySqliteTablesIfNeeded(): void {
  const legacyUpgradeDefs: Array<{
    table: string;
    createSql: string;
    copySql: string;
  }> = [
    {
      table: 'episodic_memory',
      createSql: `CREATE TABLE episodic_memory (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        dedup_hash TEXT NOT NULL,
        topic_normalized TEXT NOT NULL,
        headline_bn TEXT NOT NULL,
        summary_bn TEXT NOT NULL,
        cadence_type TEXT NOT NULL,
        published_at_utc INTEGER NOT NULL,
        UNIQUE (tenant_id, dedup_hash)
      )`,
      copySql: `INSERT INTO episodic_memory (id, tenant_id, dedup_hash, topic_normalized, headline_bn, summary_bn, cadence_type, published_at_utc)
        SELECT id, 'banglarvoice-main', dedup_hash, topic_normalized, headline_bn, summary_bn, cadence_type, published_at_utc FROM episodic_memory_legacy`,
    },
    {
      table: 'semantic_entities',
      createSql: `CREATE TABLE semantic_entities (
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        entity_key TEXT NOT NULL,
        canonical_bn TEXT NOT NULL,
        phonetic_bn TEXT NOT NULL,
        category TEXT NOT NULL,
        updated_at_utc INTEGER NOT NULL,
        PRIMARY KEY (tenant_id, entity_key)
      )`,
      copySql: `INSERT INTO semantic_entities (tenant_id, entity_key, canonical_bn, phonetic_bn, category, updated_at_utc)
        SELECT 'banglarvoice-main', entity_key, canonical_bn, phonetic_bn, category, updated_at_utc FROM semantic_entities_legacy`,
    },
    {
      table: 'scheduler_config',
      createSql: `CREATE TABLE scheduler_config (
        tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
        autopilot_enabled INTEGER NOT NULL DEFAULT 0,
        last_article_run_utc INTEGER NOT NULL DEFAULT 0,
        last_video_slot_bdt TEXT NOT NULL DEFAULT ''
      )`,
      copySql: `INSERT INTO scheduler_config (tenant_id, autopilot_enabled, last_article_run_utc, last_video_slot_bdt)
        SELECT 'banglarvoice-main', autopilot_enabled, last_article_run_utc, last_video_slot_bdt FROM scheduler_config_legacy LIMIT 1`,
    },
    {
      table: 'admin_rbac_roles',
      createSql: `CREATE TABLE admin_rbac_roles (
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        role_name TEXT NOT NULL,
        label_bn TEXT NOT NULL,
        can_submit_field INTEGER NOT NULL,
        can_verify_forensics INTEGER NOT NULL,
        can_produce_studio INTEGER NOT NULL,
        can_air_tv INTEGER NOT NULL,
        can_toggle_kill_switch INTEGER NOT NULL,
        description TEXT NOT NULL,
        PRIMARY KEY (tenant_id, role_name)
      )`,
      copySql: `INSERT INTO admin_rbac_roles (tenant_id, role_name, label_bn, can_submit_field, can_verify_forensics, can_produce_studio, can_air_tv, can_toggle_kill_switch, description)
        SELECT 'banglarvoice-main', role_name, label_bn, can_submit_field, can_verify_forensics, can_produce_studio, can_air_tv, can_toggle_kill_switch, description FROM admin_rbac_roles_legacy`,
    },
    {
      table: 'admin_kill_switches',
      createSql: `CREATE TABLE admin_kill_switches (
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        switch_key TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        updated_by_role TEXT NOT NULL,
        updated_at_utc INTEGER NOT NULL,
        PRIMARY KEY (tenant_id, switch_key)
      )`,
      copySql: `INSERT INTO admin_kill_switches (tenant_id, switch_key, label, description, enabled, updated_by_role, updated_at_utc)
        SELECT 'banglarvoice-main', switch_key, label, description, enabled, updated_by_role, updated_at_utc FROM admin_kill_switches_legacy`,
    },
    {
      table: 'articles',
      createSql: `CREATE TABLE articles (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        slug TEXT NOT NULL,
        category TEXT NOT NULL,
        headline_bn TEXT NOT NULL,
        deck_bn TEXT NOT NULL,
        body_paragraphs_json TEXT NOT NULL,
        image_url TEXT NOT NULL,
        image_alt TEXT NOT NULL,
        caption_bn TEXT NOT NULL,
        photo_credit TEXT NOT NULL,
        aspect_ratio TEXT NOT NULL,
        image_width INTEGER NOT NULL DEFAULT 1280,
        image_height INTEGER NOT NULL DEFAULT 720,
        published_label TEXT NOT NULL,
        read_minutes TEXT NOT NULL,
        audio_duration_sec INTEGER NOT NULL DEFAULT 60,
        audio_duration_label TEXT NOT NULL,
        anchor_script_bn TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_url TEXT NOT NULL,
        is_breaking INTEGER NOT NULL DEFAULT 0,
        audio_url TEXT,
        screen_label_bn TEXT,
        created_at_utc INTEGER NOT NULL,
        UNIQUE (tenant_id, slug)
      )`,
      copySql: `INSERT INTO articles (id, tenant_id, slug, category, headline_bn, deck_bn, body_paragraphs_json, image_url, image_alt, caption_bn, photo_credit, aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label, anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc)
        SELECT id, 'banglarvoice-main', slug, category, headline_bn, deck_bn, body_paragraphs_json, image_url, image_alt, caption_bn, photo_credit, aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label, anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc FROM articles_legacy`,
    },
    {
      table: 'epaper_editions',
      createSql: `CREATE TABLE epaper_editions (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        edition_date TEXT NOT NULL,
        edition_label_bn TEXT NOT NULL,
        lead_headline_bn TEXT NOT NULL,
        lead_summary_bn TEXT NOT NULL,
        page_count INTEGER NOT NULL DEFAULT 8,
        sections_json TEXT NOT NULL,
        cover_image_url TEXT NOT NULL,
        tasl_credit TEXT NOT NULL,
        created_at_utc INTEGER NOT NULL,
        UNIQUE (tenant_id, edition_date)
      )`,
      copySql: `INSERT INTO epaper_editions (id, tenant_id, edition_date, edition_label_bn, lead_headline_bn, lead_summary_bn, page_count, sections_json, cover_image_url, tasl_credit, created_at_utc)
        SELECT id, 'banglarvoice-main', edition_date, edition_label_bn, lead_headline_bn, lead_summary_bn, page_count, sections_json, cover_image_url, tasl_credit, created_at_utc FROM epaper_editions_legacy`,
    },
    {
      table: 'newsletter_subscribers',
      createSql: `CREATE TABLE newsletter_subscribers (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        email TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        preferred_edition TEXT NOT NULL DEFAULT 'daily_morning_bn',
        subscribed_at_utc INTEGER NOT NULL,
        UNIQUE (tenant_id, email)
      )`,
      copySql: `INSERT INTO newsletter_subscribers (id, tenant_id, email, status, preferred_edition, subscribed_at_utc)
        SELECT id, 'banglarvoice-main', email, status, preferred_edition, subscribed_at_utc FROM newsletter_subscribers_legacy`,
    },
    {
      table: 'ai_provider_keys',
      createSql: `CREATE TABLE ai_provider_keys (
        tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
        provider_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        encrypted_key_b64 TEXT NOT NULL,
        iv_b64 TEXT NOT NULL,
        auth_tag_b64 TEXT NOT NULL,
        key_hint TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        updated_by_role TEXT NOT NULL,
        updated_at_utc INTEGER NOT NULL,
        PRIMARY KEY (tenant_id, provider_id)
      )`,
      copySql: `INSERT INTO ai_provider_keys (tenant_id, provider_id, display_name, encrypted_key_b64, iv_b64, auth_tag_b64, key_hint, is_active, updated_by_role, updated_at_utc)
        SELECT 'banglarvoice-main', provider_id, display_name, encrypted_key_b64, iv_b64, auth_tag_b64, key_hint, is_active, updated_by_role, updated_at_utc FROM ai_provider_keys_legacy`,
    },
    {
      table: 'staff_auth_config',
      createSql: `CREATE TABLE staff_auth_config (
        tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
        passcode_hash TEXT NOT NULL,
        passcode_salt TEXT NOT NULL,
        claimed_by_role TEXT NOT NULL,
        claimed_at_utc INTEGER NOT NULL
      )`,
      copySql: `INSERT INTO staff_auth_config (tenant_id, passcode_hash, passcode_salt, claimed_by_role, claimed_at_utc)
        SELECT 'banglarvoice-main', passcode_hash, passcode_salt, claimed_by_role, claimed_at_utc FROM staff_auth_config_legacy LIMIT 1`,
    },
  ];

  const simpleAlterTables = [
    'visual_phash_memory',
    'broadcast_packages',
    'scheduler_logs',
    'field_submissions',
    'compliance_audit_logs',
    'videos',
    'social_publish_logs',
  ];

  db.exec('BEGIN IMMEDIATE;');
  try {
    for (const def of legacyUpgradeDefs) {
      if (tableExists(def.table) && !tableHasColumn(def.table, 'tenant_id')) {
        db.exec(`ALTER TABLE ${def.table} RENAME TO ${def.table}_legacy;`);
        db.exec(def.createSql);
        db.exec(def.copySql);
        db.exec(`DROP TABLE ${def.table}_legacy;`);
      }
    }

    for (const tbl of simpleAlterTables) {
      if (tableExists(tbl) && !tableHasColumn(tbl, 'tenant_id')) {
        db.exec(
          `ALTER TABLE ${tbl} ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';`,
        );
      }
    }
    if (tableExists('field_submissions')) {
      for (const [col, def] of [
        ['review_status', "TEXT NOT NULL DEFAULT 'pending_human_approval'"],
        ['reviewed_by_role', 'TEXT'],
        ['reviewed_at_utc', 'INTEGER'],
        ['review_note', 'TEXT'],
        ['ai_missing_fields_json', "TEXT NOT NULL DEFAULT '[]'"],
        ['ai_feedback_bn', 'TEXT'],
        ['ai_score', 'INTEGER'],
        ['needs_info_at_utc', 'INTEGER'],
        ['supabase_report_id', 'TEXT'],
        ['requires_authority_approval', 'INTEGER NOT NULL DEFAULT 0'],
        ['media_kind', "TEXT NOT NULL DEFAULT 'image'"],
        ['video_url', 'TEXT'],
        ['video_storage_path', 'TEXT'],
        ['video_mime_type', 'TEXT'],
        ['video_size_bytes', 'INTEGER'],
        ['video_duration_sec', 'INTEGER'],
        ['is_breaking', 'INTEGER NOT NULL DEFAULT 0'],
        ['parent_ref', 'TEXT'],
        ['update_seq', 'INTEGER NOT NULL DEFAULT 1'],
        ['public_media_url', 'TEXT'],
      ]) {
        if (!tableHasColumn('field_submissions', col)) {
          db.exec(`ALTER TABLE field_submissions ADD COLUMN ${col} ${def};`);
        }
      }
    }
    if (tableExists('articles')) {
      for (const [col, def] of [
        ['title_en', 'TEXT'],
        ['deck_en', 'TEXT'],
        ['content_en', 'TEXT'],
      ]) {
        if (!tableHasColumn('articles', col)) {
          db.exec(`ALTER TABLE articles ADD COLUMN ${col} ${def};`);
        }
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

migrateLegacySqliteTablesIfNeeded();
createFreshMultiTenantSqliteSchema();

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_sqlite_articles_tenant ON articles (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_videos_tenant ON videos (tenant_id, is_featured, sort_order ASC, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_epaper_tenant ON epaper_editions (tenant_id, edition_date DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_packages_tenant ON broadcast_packages (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_submissions_tenant ON field_submissions (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_episodic_tenant ON episodic_memory (tenant_id, published_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_audit_tenant ON compliance_audit_logs (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_social_tenant ON social_publish_logs (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_scheduler_logs_tenant ON scheduler_logs (tenant_id, created_at_utc DESC);
  CREATE INDEX IF NOT EXISTS idx_sqlite_phash_tenant ON visual_phash_memory (tenant_id, used_at_utc DESC);
`);

db.prepare(
  `DELETE FROM videos WHERE youtube_video_id IN (${DEMO_YOUTUBE_VIDEO_IDS.map(() => '?').join(', ')})`,
).run(...DEMO_YOUTUBE_VIDEO_IDS);
db.prepare(
  `DELETE FROM articles WHERE id IN (${STARTER_ARTICLE_IDS.map(() => '?').join(', ')})`,
).run(...STARTER_ARTICLE_IDS);

const bootstrappedTenants = new Set<string>();

export function ensureTenantBootstrapped(tenantId: string = DEFAULT_DB_TENANT_ID): string {
  const safeTenantId = normalizeCloudTenantId(tenantId);
  if (bootstrappedTenants.has(safeTenantId)) {
    return safeTenantId;
  }

  const nowUtc = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO tenants (id, slug, brand_name_bn, primary_domain, plan_tier, is_active, created_at_utc)
     VALUES (?, ?, ?, ?, ?, 1, ?)`,
  ).run(
    safeTenantId,
    safeTenantId,
    safeTenantId === DEFAULT_DB_TENANT_ID ? 'বাংলার ভয়েস' : safeTenantId,
    safeTenantId === DEFAULT_DB_TENANT_ID ? 'banglar-voice-studio.vercel.app' : null,
    safeTenantId === DEFAULT_DB_TENANT_ID ? 'flagship' : 'newsroom_pro',
    nowUtc,
  );

  db.prepare(
    `INSERT OR IGNORE INTO scheduler_config (tenant_id, autopilot_enabled, last_article_run_utc, last_video_slot_bdt)
     VALUES (?, 0, 0, '')`,
  ).run(safeTenantId);

  const upsertEntityStmt = db.prepare(`
    INSERT OR IGNORE INTO semantic_entities (tenant_id, entity_key, canonical_bn, phonetic_bn, category, updated_at_utc)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  for (const e of DEFAULT_SEMANTIC_ENTITIES) {
    upsertEntityStmt.run(safeTenantId, e.entity_key, e.canonical_bn, e.phonetic_bn, e.category, nowUtc);
  }

  const seedRoleStmt = db.prepare(`
    INSERT OR IGNORE INTO admin_rbac_roles
    (tenant_id, role_name, label_bn, can_submit_field, can_verify_forensics, can_produce_studio, can_air_tv, can_toggle_kill_switch, description)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const role of DEFAULT_RBAC_ROLES) {
    seedRoleStmt.run(
      safeTenantId,
      role.roleName,
      role.labelBn,
      role.canSubmitField ? 1 : 0,
      role.canVerifyForensics ? 1 : 0,
      role.canProduceStudio ? 1 : 0,
      role.canAirTv ? 1 : 0,
      role.canToggleKillSwitch ? 1 : 0,
      role.description,
    );
  }

  const seedSwitchStmt = db.prepare(`
    INSERT OR IGNORE INTO admin_kill_switches (tenant_id, switch_key, label, description, enabled, updated_by_role, updated_at_utc)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  seedSwitchStmt.run(
    safeTenantId,
    'emergency_broadcast_freeze',
    'Emergency Broadcast Freeze',
    'Halts TV 16:9 playout airing and autonomous Studio package production immediately.',
    0,
    'Editor-in-Chief',
    nowUtc,
  );
  seedSwitchStmt.run(
    safeTenantId,
    'block_unverified_assets',
    'Block Unverified EXIF/C2PA Assets',
    'Rejects any photographic asset across Reporter, Studio, and TV that lacks EXIF or C2PA provenance.',
    0,
    'Compliance Auditor',
    nowUtc,
  );
  seedSwitchStmt.run(
    safeTenantId,
    'autopilot_master_pause',
    '24/7 Autopilot Master Pause',
    'Overrides scheduled 14-min article and peak-hour video automation.',
    0,
    'Editor-in-Chief',
    nowUtc,
  );
  seedSwitchStmt.run(
    safeTenantId,
    'tv_breaking_banner_override',
    'Signal Red (#D9232E) Breaking Banner',
    'Activates high-priority Signal Red breaking news strip across Reader and TV Playout.',
    1,
    'Editor-in-Chief',
    nowUtc,
  );

  const auditCountRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM compliance_audit_logs WHERE tenant_id = ?`)
    .get(safeTenantId) as { cnt: number };
  if (auditCountRow.cnt === 0) {
    db.prepare(
      `INSERT INTO compliance_audit_logs (tenant_id, actor_role, surface, action, outcome, detail, created_at_utc)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      safeTenantId,
      'Compliance Auditor',
      'admin',
      'SYSTEM_BOOTSTRAP_POLICY_AUDIT',
      'ALLOWED',
      `Initialized 5-Role RBAC matrix, TASL copyright lock, and mandatory screen label gate for tenant ${safeTenantId}.`,
      nowUtc,
    );
  }

  db.prepare(
    `INSERT OR IGNORE INTO ai_agent_config (tenant_id, autonomy_tier, fast_track_min_score, max_retry_attempts, updated_by_role, updated_at_utc)
     VALUES (?, 'assisted_hitl', 92, 3, 'system', ?)`,
  ).run(safeTenantId, nowUtc);

  const seedBreakerStmt = db.prepare(
    `INSERT OR IGNORE INTO channel_circuit_breakers (tenant_id, channel, state, failure_count, failure_threshold, cooldown_seconds, opened_until_utc, last_error, updated_at_utc)
     VALUES (?, ?, 'closed', 0, ?, ?, NULL, NULL, ?)`,
  );
  seedBreakerStmt.run(safeTenantId, 'facebook', 3, 900, nowUtc);
  seedBreakerStmt.run(safeTenantId, 'telegram', 3, 300, nowUtc);
  seedBreakerStmt.run(safeTenantId, 'supabase', 5, 120, nowUtc);
  seedBreakerStmt.run(safeTenantId, 'video_queue', 3, 300, nowUtc);

  bootstrappedTenants.add(safeTenantId);
  return safeTenantId;
}

const nowUtc = Date.now();
ensureTenantBootstrapped(DEFAULT_DB_TENANT_ID);

export { getBdtTimestamp, hammingDistanceHex64 };

export function checkEpisodicDuplicate72h(
  dedupHash: string,
  topicNormalized: string,
  headlineBn = '',
  tenantId: string = DEFAULT_DB_TENANT_ID,
): {
  isDuplicate: boolean;
  matchedHeadline?: string;
  matchedAgeHours?: number;
} {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cutoff = Date.now() - 72 * 60 * 60 * 1000;
  const exactRow = db
    .prepare(
      `SELECT headline_bn, published_at_utc FROM episodic_memory WHERE tenant_id = ? AND dedup_hash = ? AND published_at_utc >= ?`,
    )
    .get(safeTenantId, dedupHash, cutoff) as
    | { headline_bn: string; published_at_utc: number }
    | undefined;

  if (exactRow) {
    return {
      isDuplicate: true,
      matchedHeadline: exactRow.headline_bn,
      matchedAgeHours: Math.round((Date.now() - exactRow.published_at_utc) / 3600000),
    };
  }

  const recentRows = db
    .prepare(
      `SELECT topic_normalized, headline_bn, published_at_utc FROM episodic_memory WHERE tenant_id = ? AND published_at_utc >= ?`,
    )
    .all(safeTenantId, cutoff) as Array<{
    topic_normalized: string;
    headline_bn: string;
    published_at_utc: number;
  }>;

  for (const row of recentRows) {
    const topicOverlap = computeJaccardOverlap(topicNormalized, row.topic_normalized);
    const headlineOverlap = headlineBn
      ? computeJaccardOverlap(headlineBn, row.headline_bn)
      : 0;
    if (topicOverlap >= 0.65 || headlineOverlap >= 0.68) {
      return {
        isDuplicate: true,
        matchedHeadline: row.headline_bn,
        matchedAgeHours: Math.round((Date.now() - row.published_at_utc) / 3600000),
      };
    }
  }

  return { isDuplicate: false };
}

export function recordEpisodicMemory(
  entry: {
    id: string;
    dedupHash: string;
    topicNormalized: string;
    headlineBn: string;
    summaryBn: string;
    cadenceType: CadenceType;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO episodic_memory (id, tenant_id, dedup_hash, topic_normalized, headline_bn, summary_bn, cadence_type, published_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    safeTenantId,
    entry.dedupHash,
    entry.topicNormalized,
    entry.headlineBn,
    entry.summaryBn,
    entry.cadenceType,
    now,
  );
  void mirrorUpsertToCloud(
    'episodic_memory',
    'tenant_id, dedup_hash',
    {
      id: entry.id,
      tenant_id: safeTenantId,
      dedup_hash: entry.dedupHash,
      topic_normalized: entry.topicNormalized,
      headline_bn: entry.headlineBn,
      summary_bn: entry.summaryBn,
      cadence_type: entry.cadenceType,
      published_at_utc: now,
    },
    safeTenantId,
  );
}

export function listEpisodicMemory(limit = 50, tenantId: string = DEFAULT_DB_TENANT_ID) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cutoff = Date.now() - 72 * 60 * 60 * 1000;
  return db
    .prepare(
      `SELECT id, dedup_hash, topic_normalized, headline_bn, summary_bn, cadence_type, published_at_utc
       FROM episodic_memory
       WHERE tenant_id = ? AND published_at_utc >= ?
       ORDER BY published_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, cutoff, limit) as Array<{
    id: string;
    dedup_hash: string;
    topic_normalized: string;
    headline_bn: string;
    summary_bn: string;
    cadence_type: string;
    published_at_utc: number;
  }>;
}

export function listSemanticEntities(tenantId: string = DEFAULT_DB_TENANT_ID) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  return db
    .prepare(
      `SELECT entity_key, canonical_bn, phonetic_bn, category, updated_at_utc
       FROM semantic_entities
       WHERE tenant_id = ?
       ORDER BY updated_at_utc DESC, entity_key ASC`,
    )
    .all(safeTenantId) as Array<{
    entity_key: string;
    canonical_bn: string;
    phonetic_bn: string;
    category: string;
    updated_at_utc: number;
  }>;
}

export function upsertSemanticEntity(
  entity: {
    entityKey: string;
    canonicalBn: string;
    phoneticBn: string;
    category: string;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const key = entity.entityKey.trim();
  const canonical = entity.canonicalBn.trim();
  const phonetic = entity.phoneticBn.trim();
  const cat = entity.category.trim() || 'General';
  db.prepare(
    `INSERT INTO semantic_entities (tenant_id, entity_key, canonical_bn, phonetic_bn, category, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(tenant_id, entity_key) DO UPDATE SET
       canonical_bn = excluded.canonical_bn,
       phonetic_bn = excluded.phonetic_bn,
       category = excluded.category,
       updated_at_utc = excluded.updated_at_utc`,
  ).run(safeTenantId, key, canonical, phonetic, cat, now);

  void mirrorUpsertToCloud(
    'semantic_entities',
    'tenant_id,entity_key',
    {
      tenant_id: safeTenantId,
      entity_key: key,
      canonical_bn: canonical,
      phonetic_bn: phonetic,
      category: cat,
      updated_at_utc: now,
    },
    safeTenantId,
  );
}

export function deleteSemanticEntity(
  entityKey: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): boolean {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const key = entityKey.trim();
  const result = db
    .prepare(`DELETE FROM semantic_entities WHERE tenant_id = ? AND entity_key = ?`)
    .run(safeTenantId, key);
  if (Number(result.changes) > 0) {
    void mirrorDeleteFromCloud('semantic_entities', 'entity_key', key, safeTenantId);
    return true;
  }
  return false;
}

export function isVisualPhashDuplicate(
  phashHex: string,
  threshold = 6,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): boolean {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT phash_hex FROM visual_phash_memory WHERE tenant_id = ? ORDER BY used_at_utc DESC LIMIT 300`,
    )
    .all(safeTenantId) as Array<{ phash_hex: string }>;
  for (const row of rows) {
    if (hammingDistanceHex64(phashHex, row.phash_hex) <= threshold) {
      return true;
    }
  }
  return false;
}

export function recordVisualPhash(
  entry: {
    phashHex: string;
    sourceUrl: string;
    sourcePlatform: string;
    taslCredit: string;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO visual_phash_memory (tenant_id, phash_hex, source_url, source_platform, tasl_credit, used_at_utc)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(safeTenantId, entry.phashHex, entry.sourceUrl, entry.sourcePlatform, entry.taslCredit, now);
  void mirrorInsertToCloud(
    'visual_phash_memory',
    {
      tenant_id: safeTenantId,
      phash_hex: entry.phashHex,
      source_url: entry.sourceUrl,
      source_platform: entry.sourcePlatform,
      tasl_credit: entry.taslCredit,
      used_at_utc: now,
    },
    safeTenantId,
  );
}

export function listVisualPhashMemory(limit = 40, tenantId: string = DEFAULT_DB_TENANT_ID) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  return db
    .prepare(
      `SELECT id, phash_hex, source_url, source_platform, tasl_credit, used_at_utc
       FROM visual_phash_memory
       WHERE tenant_id = ?
       ORDER BY used_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: number;
    phash_hex: string;
    source_url: string;
    source_platform: string;
    tasl_credit: string;
    used_at_utc: number;
  }>;
}

export function saveBroadcastPackage(
  pkg: {
    id: string;
    topicQuery: string;
    contract: unknown;
    cardImagePath: string;
    audioPath: string | null;
    videoPath: string | null;
    ttsEngineUsed: string;
    audioDurationSec: number;
    phashHex: string;
    verificationNotes: string[];
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const contractJson = JSON.stringify(pkg.contract);
  const notesJson = JSON.stringify(pkg.verificationNotes);
  db.prepare(
    `INSERT OR REPLACE INTO broadcast_packages
     (id, tenant_id, topic_query, contract_json, card_image_path, audio_path, video_path, tts_engine_used, audio_duration_sec, phash_hex, verification_notes_json, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    pkg.id,
    safeTenantId,
    pkg.topicQuery,
    contractJson,
    pkg.cardImagePath,
    pkg.audioPath,
    pkg.videoPath,
    pkg.ttsEngineUsed,
    pkg.audioDurationSec,
    pkg.phashHex,
    notesJson,
    now,
  );
  void mirrorUpsertToCloud(
    'broadcast_packages',
    'id',
    {
      id: pkg.id,
      tenant_id: safeTenantId,
      topic_query: pkg.topicQuery,
      contract_json: pkg.contract,
      card_image_path: pkg.cardImagePath,
      audio_path: pkg.audioPath,
      video_path: pkg.videoPath,
      tts_engine_used: pkg.ttsEngineUsed,
      audio_duration_sec: pkg.audioDurationSec,
      phash_hex: pkg.phashHex,
      verification_notes_json: pkg.verificationNotes,
      created_at_utc: now,
    },
    safeTenantId,
  );
}

export function listBroadcastPackages(
  limit = 25,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): BroadcastPackageRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, topic_query, contract_json, card_image_path, audio_path, video_path, tts_engine_used, audio_duration_sec, phash_hex, verification_notes_json, created_at_utc
       FROM broadcast_packages
       WHERE tenant_id = ?
       ORDER BY created_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    topic_query: string;
    contract_json: string;
    card_image_path: string;
    audio_path: string | null;
    video_path: string | null;
    tts_engine_used: string;
    audio_duration_sec: number;
    phash_hex: string;
    verification_notes_json: string;
    created_at_utc: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    topicQuery: r.topic_query,
    contract: JSON.parse(r.contract_json),
    cardImageUrl: `/api/media/${path.basename(r.card_image_path)}`,
    audioUrl: r.audio_path ? `/api/media/${path.basename(r.audio_path)}` : null,
    videoUrl: r.video_path ? `/api/media/${path.basename(r.video_path)}` : null,
    ttsEngineUsed: r.tts_engine_used,
    audioDurationSec: r.audio_duration_sec,
    phashHex: r.phash_hex,
    verificationNotes: JSON.parse(r.verification_notes_json),
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
}

export const BANGLADESH_PEAK_SLOTS_BDT = [
  '08:00',
  '10:00',
  '12:00',
  '14:00',
  '16:00',
  '18:00',
  '19:30',
  '21:00',
  '22:30',
  '23:45',
];

export function tryClaimVideoSlotLocal(params: {
  slotDateBdt: string;
  slotIndex: number;
  slotTimeBdt: string;
}): boolean {
  if (params.slotIndex < 1 || params.slotIndex > 10) return false;
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO video_slots (slot_date_bdt, slot_index, slot_time_bdt, status, locked_at)
       VALUES (?, ?, ?, 'rendering', ?)`,
    )
    .run(params.slotDateBdt, params.slotIndex, params.slotTimeBdt, Date.now());
  return Number(info.changes) > 0;
}

export function updateVideoSlotLocal(params: {
  slotDateBdt: string;
  slotIndex: number;
  status: 'published' | 'failed';
  youtubeId?: string | null;
}): void {
  const safeYtId =
    params.youtubeId && isValidYoutubeVideoId(params.youtubeId)
      ? params.youtubeId.trim()
      : null;
  db.prepare(
    `UPDATE video_slots
     SET status = ?, youtube_id = COALESCE(?, youtube_id)
     WHERE slot_date_bdt = ? AND slot_index = ?`,
  ).run(params.status, safeYtId, params.slotDateBdt, params.slotIndex);
}

export function getSchedulerStatus(tenantId: string = DEFAULT_DB_TENANT_ID) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cfg = db
    .prepare(
      `SELECT autopilot_enabled, last_article_run_utc, last_video_slot_bdt FROM scheduler_config WHERE tenant_id = ?`,
    )
    .get(safeTenantId) as {
    autopilot_enabled: number;
    last_article_run_utc: number;
    last_video_slot_bdt: string;
  };
  const logs = db
    .prepare(
      `SELECT id, slot_bdt, cadence_type, status, detail, created_at_utc
       FROM scheduler_logs
       WHERE tenant_id = ?
       ORDER BY created_at_utc DESC
       LIMIT 20`,
    )
    .all(safeTenantId) as Array<{
    id: number;
    slot_bdt: string;
    cadence_type: string;
    status: string;
    detail: string;
    created_at_utc: number;
  }>;

  const bdtNow = new Date(Date.now() + 6 * 60 * 60 * 1000);
  const bdtClock = bdtNow.toISOString().slice(11, 16);
  const nextVideoSlot =
    BANGLADESH_PEAK_SLOTS_BDT.find((s) => s > bdtClock) ?? BANGLADESH_PEAK_SLOTS_BDT[0];

  const nextArticleAtUtc =
    cfg.last_article_run_utc > 0
      ? cfg.last_article_run_utc + 14 * 60 * 1000
      : Date.now() + 14 * 60 * 1000;

  return {
    autopilotEnabled: Boolean(cfg.autopilot_enabled),
    lastArticleRunUtc: cfg.last_article_run_utc,
    nextArticleAtUtc,
    lastVideoSlotBdt: cfg.last_video_slot_bdt,
    currentBdtClock: bdtClock,
    nextPeakVideoSlotBdt: nextVideoSlot,
    dailyPeakVideoSlots: BANGLADESH_PEAK_SLOTS_BDT,
    logs,
  };
}

export function listAutopilotEnabledTenants(): string[] {
  ensureTenantBootstrapped(DEFAULT_DB_TENANT_ID);
  const rows = db
    .prepare(`SELECT tenant_id FROM scheduler_config WHERE autopilot_enabled = 1`)
    .all() as Array<{ tenant_id: string }>;
  return rows.map((r) => normalizeCloudTenantId(r.tenant_id));
}

export function setAutopilotEnabled(
  enabled: boolean,
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  db.prepare(`UPDATE scheduler_config SET autopilot_enabled = ? WHERE tenant_id = ?`).run(
    enabled ? 1 : 0,
    safeTenantId,
  );
  const cfg = db
    .prepare(
      `SELECT autopilot_enabled, last_article_run_utc, last_video_slot_bdt FROM scheduler_config WHERE tenant_id = ?`,
    )
    .get(safeTenantId) as {
    autopilot_enabled: number;
    last_article_run_utc: number;
    last_video_slot_bdt: string;
  };
  void mirrorUpsertToCloud(
    'scheduler_config',
    'tenant_id',
    {
      tenant_id: safeTenantId,
      autopilot_enabled: Boolean(cfg.autopilot_enabled),
      last_article_run_utc: cfg.last_article_run_utc,
      last_video_slot_bdt: cfg.last_video_slot_bdt,
    },
    safeTenantId,
  );
}

export function updateSchedulerRun(
  cadenceType: CadenceType,
  status: string,
  detail: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
  videoSlotKeyOverride?: string,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const slotBdt = getBdtTimestamp();
  const now = Date.now();
  if (cadenceType === '14_min_article') {
    db.prepare(`UPDATE scheduler_config SET last_article_run_utc = ? WHERE tenant_id = ?`).run(
      now,
      safeTenantId,
    );
  } else {
    db.prepare(`UPDATE scheduler_config SET last_video_slot_bdt = ? WHERE tenant_id = ?`).run(
      (videoSlotKeyOverride?.trim() || slotBdt.slice(0, 16)).slice(0, 16),
      safeTenantId,
    );
  }
  db.prepare(
    `INSERT INTO scheduler_logs (tenant_id, slot_bdt, cadence_type, status, detail, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(safeTenantId, slotBdt, cadenceType, status, detail, now);

  const cfg = db
    .prepare(
      `SELECT autopilot_enabled, last_article_run_utc, last_video_slot_bdt FROM scheduler_config WHERE tenant_id = ?`,
    )
    .get(safeTenantId) as {
    autopilot_enabled: number;
    last_article_run_utc: number;
    last_video_slot_bdt: string;
  };
  void mirrorUpsertToCloud(
    'scheduler_config',
    'tenant_id',
    {
      tenant_id: safeTenantId,
      autopilot_enabled: Boolean(cfg.autopilot_enabled),
      last_article_run_utc: cfg.last_article_run_utc,
      last_video_slot_bdt: cfg.last_video_slot_bdt,
    },
    safeTenantId,
  );
  void mirrorInsertToCloud(
    'scheduler_logs',
    {
      tenant_id: safeTenantId,
      slot_bdt: slotBdt,
      cadence_type: cadenceType,
      status,
      detail,
      created_at_utc: now,
    },
    safeTenantId,
  );
}

// ============================================================================
// REPORTER FIELD INGESTION + ADMIN RBAC & KILL-SWITCH GOVERNANCE
// ============================================================================

export function appendComplianceAuditLog(
  entry: {
    actorRole: string;
    surface: 'reader' | 'reporter' | 'studio' | 'admin' | 'tv';
    action: string;
    outcome: 'ALLOWED' | 'BLOCKED' | 'UPDATED';
    detail: string;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO compliance_audit_logs (tenant_id, actor_role, surface, action, outcome, detail, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(safeTenantId, entry.actorRole, entry.surface, entry.action, entry.outcome, entry.detail, now);
  void mirrorInsertToCloud(
    'compliance_audit_logs',
    {
      tenant_id: safeTenantId,
      actor_role: entry.actorRole,
      surface: entry.surface,
      action: entry.action,
      outcome: entry.outcome,
      detail: entry.detail,
      created_at_utc: now,
    },
    safeTenantId,
  );
}

export function listComplianceAuditLogs(
  limit = 40,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): ComplianceAuditLogRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, actor_role, surface, action, outcome, detail, created_at_utc
       FROM compliance_audit_logs
       WHERE tenant_id = ?
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: number;
    actor_role: string;
    surface: ComplianceAuditLogRecord['surface'];
    action: string;
    outcome: ComplianceAuditLogRecord['outcome'];
    detail: string;
    created_at_utc: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    actorRole: r.actor_role,
    surface: r.surface,
    action: r.action,
    outcome: r.outcome,
    detail: r.detail,
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
}

export function listRbacRoles(tenantId: string = DEFAULT_DB_TENANT_ID): RbacRoleRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT role_name, label_bn, can_submit_field, can_verify_forensics, can_produce_studio, can_air_tv, can_toggle_kill_switch, description
       FROM admin_rbac_roles
       WHERE tenant_id = ?`,
    )
    .all(safeTenantId) as Array<{
    role_name: AdminRoleName;
    label_bn: string;
    can_submit_field: number;
    can_verify_forensics: number;
    can_produce_studio: number;
    can_air_tv: number;
    can_toggle_kill_switch: number;
    description: string;
  }>;

  return rows.map((r) => ({
    roleName: r.role_name,
    labelBn: r.label_bn,
    canSubmitField: Boolean(r.can_submit_field),
    canVerifyForensics: Boolean(r.can_verify_forensics),
    canProduceStudio: Boolean(r.can_produce_studio),
    canAirTv: Boolean(r.can_air_tv),
    canToggleKillSwitch: Boolean(r.can_toggle_kill_switch),
    description: r.description,
  }));
}

export function listKillSwitches(tenantId: string = DEFAULT_DB_TENANT_ID): KillSwitchRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT switch_key, label, description, enabled, updated_by_role, updated_at_utc
       FROM admin_kill_switches
       WHERE tenant_id = ?`,
    )
    .all(safeTenantId) as Array<{
    switch_key: KillSwitchKey;
    label: string;
    description: string;
    enabled: number;
    updated_by_role: AdminRoleName;
    updated_at_utc: number;
  }>;

  return rows.map((r) => ({
    switchKey: r.switch_key,
    label: r.label,
    description: r.description,
    enabled: Boolean(r.enabled),
    updatedByRole: r.updated_by_role,
    updatedAtUtc: new Date(r.updated_at_utc).toISOString(),
  }));
}

export function getKillSwitchMap(
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Record<KillSwitchKey, boolean> {
  const list = listKillSwitches(tenantId);
  const map: Record<KillSwitchKey, boolean> = {
    emergency_broadcast_freeze: false,
    block_unverified_assets: false,
    autopilot_master_pause: false,
    tv_breaking_banner_override: false,
  };
  for (const item of list) {
    map[item.switchKey] = item.enabled;
  }
  return map;
}

export function setKillSwitchState(
  params: {
    switchKey: KillSwitchKey;
    enabled: boolean;
    updatedByRole: AdminRoleName;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `UPDATE admin_kill_switches
     SET enabled = ?, updated_by_role = ?, updated_at_utc = ?
     WHERE tenant_id = ? AND switch_key = ?`,
  ).run(params.enabled ? 1 : 0, params.updatedByRole, now, safeTenantId, params.switchKey);

  const row = db
    .prepare(
      `SELECT switch_key, label, description, enabled, updated_by_role, updated_at_utc
       FROM admin_kill_switches WHERE tenant_id = ? AND switch_key = ?`,
    )
    .get(safeTenantId, params.switchKey) as
    | {
        switch_key: string;
        label: string;
        description: string;
        enabled: number;
        updated_by_role: string;
        updated_at_utc: number;
      }
    | undefined;
  if (row) {
    void mirrorUpsertToCloud(
      'admin_kill_switches',
      'tenant_id,switch_key',
      {
        tenant_id: safeTenantId,
        switch_key: row.switch_key,
        label: row.label,
        description: row.description,
        enabled: Boolean(row.enabled),
        updated_by_role: row.updated_by_role,
        updated_at_utc: row.updated_at_utc,
      },
      safeTenantId,
    );
  }

  if (params.switchKey === 'autopilot_master_pause' && params.enabled) {
    setAutopilotEnabled(false, safeTenantId);
  }
}

type UnifiedReviewStatus = FieldSubmissionRecord['reviewStatus'];

export async function uploadReporterImageToPublicStorage(
  imageBuffer: Buffer,
  filename: string,
  contentType = 'image/jpeg',
): Promise<{ uploaded: boolean; publicUrl?: string; reason?: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  const bucket = (process.env.SUPABASE_STORAGE_BUCKET ?? 'banglar-voice-media').trim() || 'banglar-voice-media';
  if (!supabaseUrl || !serviceKey) {
    return { uploaded: false, reason: 'supabase_unconfigured' };
  }
  const safeName = filename.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80);
  const objectKey = `reporter-verified/${safeName}`;
  try {
    const res = await fetch(
      `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${objectKey}`,
      {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': contentType,
          'x-upsert': 'true',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
        body: new Uint8Array(imageBuffer),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!res.ok) {
      return { uploaded: false, reason: `http_${res.status}` };
    }
    return {
      uploaded: true,
      publicUrl: `${supabaseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectKey}`,
    };
  } catch (err) {
    return { uploaded: false, reason: err instanceof Error ? err.message : 'upload_failed' };
  }
}

export async function createSignedVideoUploadUrl(params: {
  filename: string;
  contentType: string;
  sizeBytes: number;
  draftId: string;
}): Promise<{
  ok: boolean;
  signedUploadUrl?: string;
  token?: string;
  storagePath?: string;
  bucket?: string;
  reason?: string;
}> {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { ok: false, reason: 'supabase_unconfigured' };
  }
  const safeDraft = params.draftId.replace(/[^a-zA-Z0-9_-]+/g, '').slice(0, 40) || `v_${Date.now()}`;
  const safeFile = params.filename.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 64) || 'clip.mp4';
  const objectPath = `staff/${safeDraft}/${Date.now()}-${safeFile}`;
  try {
    const res = await fetch(
      `${supabaseUrl}/storage/v1/object/upload/sign/field-media/${objectPath}`,
      {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!res.ok) {
      return { ok: false, reason: `http_${res.status}` };
    }
    const data = (await res.json().catch(() => ({}))) as { url?: string; token?: string };
    const signedPath = String(data.url ?? '');
    if (!signedPath) {
      return { ok: false, reason: 'missing_signed_url' };
    }
    const fullSignedUrl = signedPath.startsWith('http')
      ? signedPath
      : `${supabaseUrl}/storage/v1${signedPath.startsWith('/') ? '' : '/'}${signedPath}`;
    return {
      ok: true,
      signedUploadUrl: fullSignedUrl,
      token: data.token,
      storagePath: objectPath,
      bucket: 'field-media',
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'sign_failed' };
  }
}

export function getAiAgentConfig(tenantId: string = DEFAULT_DB_TENANT_ID): AiAgentConfigRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const row = db
    .prepare(
      `SELECT autonomy_tier, fast_track_min_score, max_retry_attempts, updated_by_role, updated_at_utc
       FROM ai_agent_config WHERE tenant_id = ?`,
    )
    .get(safeTenantId) as
    | {
        autonomy_tier: AgentAutonomyTier;
        fast_track_min_score: number;
        max_retry_attempts: number;
        updated_by_role: string;
        updated_at_utc: number;
      }
    | undefined;
  return {
    autonomyTier: row?.autonomy_tier === 'policy_fast_track' ? 'policy_fast_track' : 'assisted_hitl',
    fastTrackMinScore: row?.fast_track_min_score ?? 92,
    maxRetryAttempts: row?.max_retry_attempts ?? 3,
    updatedByRole: row?.updated_by_role ?? 'system',
    updatedAtUtc: new Date(row?.updated_at_utc ?? Date.now()).toISOString(),
  };
}

export function setAiAgentConfig(
  params: { autonomyTier: AgentAutonomyTier; fastTrackMinScore?: number; updatedByRole: string },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): AiAgentConfigRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const minScore = Math.max(80, Math.min(100, Math.round(params.fastTrackMinScore ?? 92)));
  db.prepare(
    `UPDATE ai_agent_config
     SET autonomy_tier = ?, fast_track_min_score = ?, updated_by_role = ?, updated_at_utc = ?
     WHERE tenant_id = ?`,
  ).run(params.autonomyTier, minScore, params.updatedByRole, now, safeTenantId);

  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (supabaseUrl && serviceKey) {
    void fetch(`${supabaseUrl}/rest/v1/ai_agent_config?key=eq.default`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Profile': 'public',
      },
      body: JSON.stringify({
        autonomy_tier: params.autonomyTier,
        fast_track_min_score: minScore,
        updated_by: params.updatedByRole,
        updated_at: new Date(now).toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }
  return getAiAgentConfig(safeTenantId);
}

export function listChannelCircuitBreakers(
  tenantId: string = DEFAULT_DB_TENANT_ID,
): ChannelCircuitBreakerRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT channel, state, failure_count, failure_threshold, cooldown_seconds, opened_until_utc, last_error, updated_at_utc
       FROM channel_circuit_breakers WHERE tenant_id = ? ORDER BY channel ASC`,
    )
    .all(safeTenantId) as Array<{
    channel: CircuitBreakerChannel;
    state: CircuitBreakerState;
    failure_count: number;
    failure_threshold: number;
    cooldown_seconds: number;
    opened_until_utc: number | null;
    last_error: string | null;
    updated_at_utc: number;
  }>;
  return rows.map((r) => ({
    channel: r.channel,
    state: r.state,
    failureCount: r.failure_count,
    failureThreshold: r.failure_threshold,
    cooldownSeconds: r.cooldown_seconds,
    openedUntilUtc: r.opened_until_utc ? new Date(r.opened_until_utc).toISOString() : null,
    lastError: r.last_error ?? null,
    updatedAtUtc: new Date(r.updated_at_utc).toISOString(),
  }));
}

export function recordLocalCircuitOutcome(
  channel: CircuitBreakerChannel,
  ok: boolean,
  errorText: string | null = null,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): void {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const row = db
    .prepare(
      `SELECT failure_count, failure_threshold, cooldown_seconds FROM channel_circuit_breakers WHERE tenant_id = ? AND channel = ?`,
    )
    .get(safeTenantId, channel) as
    | { failure_count: number; failure_threshold: number; cooldown_seconds: number }
    | undefined;
  if (!row) return;
  if (ok) {
    db.prepare(
      `UPDATE channel_circuit_breakers
       SET state = 'closed', failure_count = 0, opened_until_utc = NULL, updated_at_utc = ?
       WHERE tenant_id = ? AND channel = ?`,
    ).run(now, safeTenantId, channel);
    return;
  }
  const nextFailures = row.failure_count + 1;
  const shouldOpen = nextFailures >= row.failure_threshold;
  db.prepare(
    `UPDATE channel_circuit_breakers
     SET state = ?, failure_count = ?, opened_until_utc = ?, last_error = ?, updated_at_utc = ?
     WHERE tenant_id = ? AND channel = ?`,
  ).run(
    shouldOpen ? 'open' : 'closed',
    nextFailures,
    shouldOpen ? now + row.cooldown_seconds * 1000 : null,
    (errorText ?? 'unknown_error').slice(0, 300),
    now,
    safeTenantId,
    channel,
  );
}

export function resetChannelCircuitBreaker(
  channel: CircuitBreakerChannel,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): ChannelCircuitBreakerRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  db.prepare(
    `UPDATE channel_circuit_breakers
     SET state = 'closed', failure_count = 0, opened_until_utc = NULL, last_error = NULL, updated_at_utc = ?
     WHERE tenant_id = ? AND channel = ?`,
  ).run(Date.now(), safeTenantId, channel);
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (supabaseUrl && serviceKey) {
    void fetch(`${supabaseUrl}/rest/v1/rpc/record_channel_outcome`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify({ p_channel: channel, p_ok: true }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => undefined);
  }
  return listChannelCircuitBreakers(safeTenantId);
}

export function recordLocalAgentRun(
  entry: {
    idempotencyKey: string;
    submissionId: string | null;
    decision: string;
    status: AiAgentRunRecord['status'];
    channels: string[];
    lastError?: string | null;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): void {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `INSERT INTO ai_agent_runs (id, tenant_id, idempotency_key, submission_id, decision, status, attempt_count, channels_json, last_error, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
     ON CONFLICT(tenant_id, idempotency_key) DO UPDATE SET
       decision = excluded.decision,
       status = excluded.status,
       attempt_count = ai_agent_runs.attempt_count + 1,
       channels_json = excluded.channels_json,
       last_error = excluded.last_error`,
  ).run(
    `run_${now}_${crypto.randomBytes(3).toString('hex')}`,
    safeTenantId,
    entry.idempotencyKey,
    entry.submissionId,
    entry.decision,
    entry.status,
    JSON.stringify(entry.channels),
    entry.lastError ?? null,
    now,
  );
}

export function listLocalAgentRuns(
  limit = 20,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): AiAgentRunRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, idempotency_key, submission_id, decision, status, attempt_count, channels_json, last_error, created_at_utc
       FROM ai_agent_runs WHERE tenant_id = ? ORDER BY created_at_utc DESC LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    idempotency_key: string;
    submission_id: string | null;
    decision: string;
    status: AiAgentRunRecord['status'];
    attempt_count: number;
    channels_json: string;
    last_error: string | null;
    created_at_utc: number;
  }>;
  return rows.map((r) => {
    let channels: string[] = [];
    try {
      const parsed = JSON.parse(r.channels_json);
      if (Array.isArray(parsed)) channels = parsed.map(String);
    } catch {
      channels = [];
    }
    return {
      id: r.id,
      idempotencyKey: r.idempotency_key,
      submissionId: r.submission_id,
      decision: r.decision,
      status: r.status,
      attemptCount: r.attempt_count,
      channels,
      lastError: r.last_error,
      createdAtUtc: new Date(r.created_at_utc).toISOString(),
    };
  });
}

function resolveDurablePublicImageUrl(record: FieldSubmissionRecord): string | null {
  const candidates = [record.publicMediaUrl, record.imagePreviewUrl];
  for (const raw of candidates) {
    const u = String(raw ?? '').trim();
    if (!u || !u.startsWith('https://')) continue;
    // Never treat private/expiring signed Storage URLs as durable public article covers
    if (u.includes('/storage/v1/object/sign/') || u.includes('/storage/v1/object/authenticated/')) {
      continue;
    }
    return u;
  }
  return null;
}

export async function mirrorFieldSubmissionToCanonicalSupabase(
  record: FieldSubmissionRecord,
): Promise<{ synced: boolean; reportId?: string; reason?: string }> {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { synced: false, reason: 'supabase_unconfigured' };
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Profile': 'public',
    'Accept-Profile': 'public',
  };
  try {
    let reporterId = (process.env.DEFAULT_REPORTER_PROFILE_ID ?? '').trim();
    if (!reporterId) {
      const profRes = await fetch(
        `${supabaseUrl}/rest/v1/profiles?select=id&order=created_at.asc&limit=1`,
        { headers, signal: AbortSignal.timeout(5000) },
      );
      if (profRes.ok) {
        const profs = (await profRes.json().catch(() => [])) as Array<{ id?: string }>;
        reporterId = profs[0]?.id ?? '';
      }
    }
    if (!reporterId) {
      return { synced: false, reason: 'no_profile_id' };
    }

    const canonicalStatus =
      record.reviewStatus === 'needs_info'
        ? 'needs_info'
        : record.reviewStatus === 'ready_for_approval'
          ? 'ready_for_approval'
          : record.reviewStatus === 'approved'
            ? 'approved_for_live'
            : record.reviewStatus === 'rejected'
              ? 'rejected'
              : 'pending_review';

    const durablePublicImg = resolveDurablePublicImageUrl(record);
    const mediaUrls: string[] = [];
    if (durablePublicImg) mediaUrls.push(durablePublicImg);
    if (record.videoStoragePath) mediaUrls.push(record.videoStoragePath);
    else if (record.videoUrl && /^https:\/\//i.test(record.videoUrl)) mediaUrls.push(record.videoUrl);

    const payload: Record<string, unknown> = {
      reporter_id: reporterId,
      title: record.headlineBn,
      description: record.summaryBn || record.headlineBn,
      media_urls: mediaUrls,
      location: record.locationBn,
      captured_at: record.createdAtUtc,
      status: canonicalStatus,
      source_submission_id: record.id,
      credit_attribution: record.taslCredit || record.reporterName,
      is_breaking: Boolean(record.isBreaking),
      parent_ref: record.parentRef ?? null,
      update_seq: record.updateSeq ?? 1,
      media_kind: record.mediaKind ?? 'image',
      video_storage_path: record.videoStoragePath ?? null,
      video_url: record.videoUrl ?? null,
      video_duration_sec: record.videoDurationSec ?? null,
      video_mime_type: record.videoMimeType ?? null,
      video_size_bytes: record.videoSizeBytes ?? null,
      public_media_url: durablePublicImg,
    };

    let res = await fetch(
      `${supabaseUrl}/rest/v1/field_reports?on_conflict=source_submission_id`,
      {
        method: 'POST',
        headers: {
          ...headers,
          Prefer: 'resolution=merge-duplicates,return=representation',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(6000),
      },
    );
    // Graceful fallback if new columns migration hasn't been pushed yet
    if (res.status === 400) {
      const legacyPayload = {
        reporter_id: payload.reporter_id,
        title: payload.title,
        description: payload.description,
        media_urls: payload.media_urls,
        location: payload.location,
        captured_at: payload.captured_at,
        status: payload.status,
        source_submission_id: payload.source_submission_id,
        credit_attribution: payload.credit_attribution,
      };
      res = await fetch(
        `${supabaseUrl}/rest/v1/field_reports?on_conflict=source_submission_id`,
        {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify(legacyPayload),
          signal: AbortSignal.timeout(6000),
        },
      );
    }
    if (!res.ok) {
      recordLocalCircuitOutcome('supabase', false, `field_reports_http_${res.status}`);
      return { synced: false, reason: `http_${res.status}` };
    }
    recordLocalCircuitOutcome('supabase', true);
    const rows = (await res.json().catch(() => [])) as Array<{ id?: string }>;
    const reportId = rows[0]?.id;
    if (reportId) {
      db.prepare(`UPDATE field_submissions SET supabase_report_id = ? WHERE id = ?`).run(
        reportId,
        record.id,
      );
    }
    return { synced: true, reportId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    recordLocalCircuitOutcome('supabase', false, msg);
    return { synced: false, reason: msg };
  }
}

const DEFAULT_VIDEO_DAILY_QUOTA_LIMIT = 5;

export function getVideoDailyQuotaLimit(): number {
  const parsed = Number.parseInt(String(process.env.VIDEO_DAILY_QUOTA_LIMIT ?? ''), 10);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 20) return parsed;
  return DEFAULT_VIDEO_DAILY_QUOTA_LIMIT;
}

function getBdtDateParts(now: Date = new Date()): { bdtDate: string; dayStartIso: string; dayEndIso: string; nextMorningIso: string } {
  const bdtMs = now.getTime() + 6 * 60 * 60 * 1000;
  const bdt = new Date(bdtMs);
  const y = bdt.getUTCFullYear();
  const m = String(bdt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(bdt.getUTCDate()).padStart(2, '0');
  const bdtDate = `${y}-${m}-${d}`;
  const startUtcMs = Date.UTC(y, bdt.getUTCMonth(), bdt.getUTCDate(), 0, 0, 0) - 6 * 60 * 60 * 1000;
  const endUtcMs = startUtcMs + 24 * 60 * 60 * 1000;
  const nextMorningUtcMs = endUtcMs + 8 * 60 * 60 * 1000; // Next day 08:00 BDT slot
  return {
    bdtDate,
    dayStartIso: new Date(startUtcMs).toISOString(),
    dayEndIso: new Date(endUtcMs).toISOString(),
    nextMorningIso: new Date(nextMorningUtcMs).toISOString(),
  };
}

export async function checkVideoDailyQuota(): Promise<VideoQuotaStatusRecord> {
  const dailyLimit = getVideoDailyQuotaLimit();
  const { bdtDate, dayStartIso, dayEndIso } = getBdtDateParts();
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return {
      bdtDate,
      dailyLimit,
      usedToday: 0,
      remaining: dailyLimit,
      quotaAvailable: true,
      articlesUncapped: true,
    };
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Profile': 'public',
    'Accept-Profile': 'public',
  };
  try {
    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/check_video_daily_quota`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ p_daily_limit: dailyLimit, p_bdt_date: bdtDate }),
      signal: AbortSignal.timeout(5000),
    });
    if (rpcRes.ok) {
      const data = (await rpcRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (data && typeof data.used_today === 'number') {
        const usedToday = Math.max(0, Number(data.used_today));
        return {
          bdtDate: String(data.bdt_date ?? bdtDate),
          dailyLimit: Number(data.daily_limit ?? dailyLimit),
          usedToday,
          remaining: Math.max(0, Number(data.remaining ?? dailyLimit - usedToday)),
          quotaAvailable: Boolean(data.quota_available),
          articlesUncapped: true,
        };
      }
    }
    // Fallback REST count if migration RPC is not pushed yet
    const cntRes = await fetch(
      `${supabaseUrl}/rest/v1/video_generation_jobs?select=id&status=in.(queued,scripting,rendering,needs_review,publishing,published)&created_at=gte.${encodeURIComponent(dayStartIso)}&created_at=lt.${encodeURIComponent(dayEndIso)}`,
      { headers, signal: AbortSignal.timeout(5000) },
    );
    if (cntRes.ok) {
      const rows = (await cntRes.json().catch(() => [])) as Array<{ id?: string }>;
      const usedToday = rows.length;
      return {
        bdtDate,
        dailyLimit,
        usedToday,
        remaining: Math.max(0, dailyLimit - usedToday),
        quotaAvailable: usedToday < dailyLimit,
        articlesUncapped: true,
      };
    }
  } catch {
    // Fail-open on read error so we don't halt articles; DB partial unique index guards dupes
  }
  return {
    bdtDate,
    dailyLimit,
    usedToday: 0,
    remaining: dailyLimit,
    quotaAvailable: true,
    articlesUncapped: true,
  };
}

export function getYouTubeLiveState(
  tenantId: string = DEFAULT_DB_TENANT_ID,
): YouTubeLiveStateRecord | null {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT youtube_live_video_id, youtube_broadcast_status, is_live_now, vod_url,
              title_bn, article_id, thumbnail_url, updated_at_utc
         FROM youtube_live_state
        WHERE tenant_id = ?`,
    )
    .get(tenantId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const statusRaw = String(row.youtube_broadcast_status ?? 'upcoming');
  const youtubeBroadcastStatus: YouTubeBroadcastStatus =
    statusRaw === 'live' || statusRaw === 'ended_vod' ? statusRaw : 'upcoming';
  return {
    youtubeLiveVideoId: String(row.youtube_live_video_id ?? ''),
    youtubeBroadcastStatus,
    isLiveNow: Boolean(row.is_live_now),
    vodUrl: row.vod_url ? String(row.vod_url) : null,
    titleBn: String(row.title_bn ?? ''),
    articleId: row.article_id ? String(row.article_id) : null,
    thumbnailUrl: row.thumbnail_url ? String(row.thumbnail_url) : null,
    updatedAtUtc: String(row.updated_at_utc ?? ''),
  };
}

export function saveYouTubeLiveState(
  entry: Omit<YouTubeLiveStateRecord, 'updatedAtUtc'> & { updatedAtUtc?: string },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): YouTubeLiveStateRecord {
  const db = getDb();
  const updatedAtUtc = entry.updatedAtUtc ?? new Date().toISOString();
  db.prepare(
    `INSERT OR REPLACE INTO youtube_live_state
      (tenant_id, youtube_live_video_id, youtube_broadcast_status, is_live_now, vod_url, title_bn, article_id, thumbnail_url, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    tenantId,
    entry.youtubeLiveVideoId,
    entry.youtubeBroadcastStatus,
    entry.isLiveNow ? 1 : 0,
    entry.vodUrl ?? null,
    entry.titleBn,
    entry.articleId ?? null,
    entry.thumbnailUrl ?? null,
    updatedAtUtc,
  );
  return { ...entry, updatedAtUtc };
}

export async function syncYouTubeLiveBroadcastToCloud(params: {
  youtubeLiveVideoId: string;
  youtubeBroadcastStatus: YouTubeBroadcastStatus;
  isLiveNow: boolean;
  vodUrl: string | null;
  titleBn: string;
  thumbnailUrl?: string | null;
  articleId?: string | null;
  tenantId?: string;
}): Promise<{ synced: boolean; videoRowId?: string; articlePatched?: boolean; reason?: string }> {
  const tenantId = params.tenantId ?? DEFAULT_DB_TENANT_ID;
  if (!isValidYoutubeVideoId(params.youtubeLiveVideoId)) {
    return { synced: false, reason: 'invalid_youtube_video_id' };
  }
  const nowIso = new Date().toISOString();
  const watchUrl = `https://www.youtube.com/watch?v=${params.youtubeLiveVideoId}`;
  const embedUrl = `https://www.youtube-nocookie.com/embed/${params.youtubeLiveVideoId}?rel=0`;
  const effectiveVodUrl = params.youtubeBroadcastStatus === 'ended_vod' ? (params.vodUrl || watchUrl) : null;

  saveYouTubeLiveState(
    {
      youtubeLiveVideoId: params.youtubeLiveVideoId,
      youtubeBroadcastStatus: params.youtubeBroadcastStatus,
      isLiveNow: params.isLiveNow,
      vodUrl: effectiveVodUrl,
      titleBn: params.titleBn,
      articleId: params.articleId ?? null,
      thumbnailUrl: params.thumbnailUrl ?? null,
      updatedAtUtc: nowIso,
    },
    tenantId,
  );

  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { synced: false, reason: 'supabase_unconfigured' };
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Profile': 'public',
    'Accept-Profile': 'public',
  };

  try {
    // Upsert live or ended VOD archive into public.videos using non-partial UNIQUE (youtube_id)
    const videoBase = {
      youtube_id: params.youtubeLiveVideoId,
      title_bn: params.titleBn,
      category_key: 'national',
      thumbnail_url: params.thumbnailUrl || `https://i.ytimg.com/vi/${params.youtubeLiveVideoId}/hqdefault.jpg`,
      video_url: effectiveVodUrl || watchUrl,
      embed_url: embedUrl,
      is_live: params.isLiveNow,
      status: params.isLiveNow ? 'live' : 'published',
      published_at: nowIso,
      updated_at: nowIso,
    };
    const videoExtended = {
      ...videoBase,
      youtube_live_video_id: params.youtubeLiveVideoId,
      youtube_broadcast_status: params.youtubeBroadcastStatus,
      is_live_now: params.isLiveNow,
      vod_url: effectiveVodUrl,
    };
    let vidRes = await fetch(`${supabaseUrl}/rest/v1/videos?on_conflict=youtube_id`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(videoExtended),
      signal: AbortSignal.timeout(6000),
    });
    if (vidRes.status === 400) {
      // Fallback if live/VOD columns migration is not pushed yet
      vidRes = await fetch(`${supabaseUrl}/rest/v1/videos?on_conflict=youtube_id`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(videoBase),
        signal: AbortSignal.timeout(6000),
      });
    }
    let videoRowId: string | undefined;
    if (vidRes.ok) {
      const rows = (await vidRes.json().catch(() => [])) as Array<{ id?: string }>;
      videoRowId = rows[0]?.id;
      recordLocalCircuitOutcome('supabase', true);
    } else {
      recordLocalCircuitOutcome('supabase', false, `videos_live_http_${vidRes.status}`);
    }

    // Patch linked article(s) so Reader & TV apps flip is_live_now immediately
    let articlePatched = false;
    const artPatchFilter = params.articleId
      ? `id=eq.${encodeURIComponent(params.articleId)}`
      : `youtube_live_video_id=eq.${encodeURIComponent(params.youtubeLiveVideoId)}`;
    const artRes = await fetch(`${supabaseUrl}/rest/v1/articles?${artPatchFilter}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=minimal' },
      body: JSON.stringify({
        youtube_live_video_id: params.youtubeLiveVideoId,
        youtube_broadcast_status: params.youtubeBroadcastStatus,
        is_live_now: params.isLiveNow,
        vod_url: effectiveVodUrl,
        updated_at: nowIso,
      }),
      signal: AbortSignal.timeout(5000),
    });
    articlePatched = artRes.ok;

    return { synced: vidRes.ok, videoRowId, articlePatched };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    recordLocalCircuitOutcome('supabase', false, msg);
    return { synced: false, reason: msg };
  }
}

async function enqueueApprovedReporterVideoJob(
  supabaseUrl: string,
  headers: Record<string, string>,
  articleId: string,
  record: FieldSubmissionRecord,
  actorRole: string,
): Promise<{
  queued: boolean;
  jobId?: string;
  jobStatus?: 'queued' | 'deferred_quota';
  idempotencyKey?: string;
  reason?: string;
}> {
  const hasVideo = record.mediaKind === 'video' || Boolean(record.videoStoragePath || record.videoUrl);
  if (!hasVideo) return { queued: false, reason: 'not_video' };

  const idempotencyKey = `vidjob:${articleId}:${record.id}:${record.updateSeq ?? 1}`;
  const quota = await checkVideoDailyQuota();
  const { bdtDate, nextMorningIso } = getBdtDateParts();
  const targetStatus: 'queued' | 'deferred_quota' = quota.quotaAvailable ? 'queued' : 'deferred_quota';

  const basePayload = {
    article_id: articleId,
    title: record.headlineBn,
    status: targetStatus,
    caption_bn: record.summaryBn || record.headlineBn,
    next_attempt_at: targetStatus === 'deferred_quota' ? nextMorningIso : new Date().toISOString(),
    script_json: {
      source: 'reporter_video_hitl',
      idempotency_key: idempotencyKey,
      submission_id: record.id,
      supabase_report_id: record.supabaseReportId ?? null,
      video_storage_path: record.videoStoragePath ?? null,
      video_url: record.videoUrl ?? null,
      video_mime_type: record.videoMimeType ?? null,
      video_duration_sec: record.videoDurationSec ?? null,
      video_size_bytes: record.videoSizeBytes ?? null,
      is_breaking: Boolean(record.isBreaking),
      parent_ref: record.parentRef ?? null,
      update_seq: record.updateSeq ?? 1,
      approved_by: actorRole,
      quota_status: quota,
    },
  };

  try {
    let res = await fetch(`${supabaseUrl}/rest/v1/video_generation_jobs`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        ...basePayload,
        idempotency_key: idempotencyKey,
        quota_slot_date: bdtDate,
        scheduled_for: basePayload.next_attempt_at,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.status === 400) {
      // Fallback if deferred_quota / idempotency_key migration is pending
      res = await fetch(`${supabaseUrl}/rest/v1/video_generation_jobs`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify({
          ...basePayload,
          status: 'queued',
        }),
        signal: AbortSignal.timeout(6000),
      });
    }
    if (res.status === 409) {
      return { queued: true, jobStatus: targetStatus, idempotencyKey, reason: 'already_active_job' };
    }
    if (!res.ok) {
      recordLocalCircuitOutcome('video_queue', false, `http_${res.status}`);
      return { queued: false, idempotencyKey, reason: `http_${res.status}` };
    }
    recordLocalCircuitOutcome('video_queue', true);
    const rows = (await res.json().catch(() => [])) as Array<{ id?: string; status?: string }>;
    const resolvedStatus = rows[0]?.status === 'deferred_quota' ? 'deferred_quota' : targetStatus;
    return {
      queued: true,
      jobId: rows[0]?.id,
      jobStatus: resolvedStatus,
      idempotencyKey,
      reason: resolvedStatus === 'deferred_quota' ? `daily_video_quota_full:${quota.usedToday}/${quota.dailyLimit}` : 'queued_within_quota',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    recordLocalCircuitOutcome('video_queue', false, msg);
    return { queued: false, idempotencyKey, reason: msg };
  }
}

export async function publishApprovedSubmissionToPublicArticles(
  record: FieldSubmissionRecord,
  actorRole: string,
): Promise<{
  published: boolean;
  articleId?: string;
  videoJobQueued?: boolean;
  videoJobId?: string;
  videoJobStatus?: 'queued' | 'deferred_quota';
  videoIdempotencyKey?: string;
  articlesUncapped?: boolean;
  reason?: string;
}> {
  const supabaseUrl = (process.env.SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return { published: false, reason: 'supabase_unconfigured' };
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Profile': 'public',
    'Accept-Profile': 'public',
  };
  const slugBase = record.id.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 48);
  const nowIso = new Date().toISOString();
  const durablePublicImg = resolveDurablePublicImageUrl(record);
  const isBreaking = Boolean(record.isBreaking);

  const extendedFields = {
    is_breaking: isBreaking,
    ...(isBreaking ? { breaking_verified_at: nowIso } : {}),
    parent_ref: record.parentRef ?? null,
    update_seq: record.updateSeq ?? 1,
    media_kind: record.mediaKind ?? 'image',
    video_url: record.videoUrl ?? null,
  };

  try {
    // 1. If linked to canonical public.field_reports, PATCH the pending article
    if (record.supabaseReportId) {
      const basePatch = {
        title_bn: record.headlineBn,
        content_bn: record.summaryBn || record.headlineBn,
        excerpt_bn: (record.summaryBn || record.headlineBn).slice(0, 200),
        featured_image: durablePublicImg,
        image_rights_verified: Boolean(record.licenseVerified && durablePublicImg),
        status: 'published',
        workflow_status: 'published',
        editorial_status: 'published',
        verification_status: 'verified',
        human_verified: true,
        published_at: nowIso,
        review_reason: `approved_by:${actorRole}`,
        updated_at: nowIso,
      };
      let patchRes = await fetch(
        `${supabaseUrl}/rest/v1/articles?field_report_id=eq.${encodeURIComponent(record.supabaseReportId)}`,
        {
          method: 'PATCH',
          headers: { ...headers, Prefer: 'return=representation' },
          body: JSON.stringify({ ...basePatch, ...extendedFields }),
          signal: AbortSignal.timeout(6000),
        },
      );
      if (patchRes.status === 400) {
        patchRes = await fetch(
          `${supabaseUrl}/rest/v1/articles?field_report_id=eq.${encodeURIComponent(record.supabaseReportId)}`,
          {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=representation' },
            body: JSON.stringify({ ...basePatch, is_breaking: isBreaking }),
            signal: AbortSignal.timeout(6000),
          },
        );
      }
      if (patchRes.ok) {
        const updated = (await patchRes.json().catch(() => [])) as Array<{ id?: string }>;
        if (updated[0]?.id) {
          recordLocalCircuitOutcome('supabase', true);
          const vJob = await enqueueApprovedReporterVideoJob(supabaseUrl, headers, updated[0].id, record, actorRole);
          return {
            published: true,
            articleId: updated[0].id,
            videoJobQueued: vJob.queued,
            videoJobId: vJob.jobId,
            videoJobStatus: vJob.jobStatus,
            videoIdempotencyKey: vJob.idempotencyKey,
            articlesUncapped: true,
          };
        }
      }
    }

    // 2. Otherwise upsert directly into public.articles so Web, Cards, Video & TV Playout see it immediately
    const baseInsert = {
      slug: `field-${slugBase}`,
      field_report_id: record.supabaseReportId ?? null,
      title_bn: record.headlineBn,
      content_bn: record.summaryBn || record.headlineBn,
      excerpt_bn: (record.summaryBn || record.headlineBn).slice(0, 200),
      category_key: 'national',
      category: 'national',
      featured_image: durablePublicImg,
      image_rights_verified: Boolean(record.licenseVerified && durablePublicImg),
      source_name: record.reporterName || 'Field Reporter',
      source_url: record.sourceCitation || null,
      status: 'published',
      workflow_status: 'published',
      editorial_status: 'published',
      verification_status: 'verified',
      human_verified: true,
      origin: 'manual',
      source_type: 'editorial',
      published_at: nowIso,
      review_reason: `approved_by:${actorRole}`,
    };
    let insertRes = await fetch(
      `${supabaseUrl}/rest/v1/articles?on_conflict=slug`,
      {
        method: 'POST',
        headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({ ...baseInsert, ...extendedFields }),
        signal: AbortSignal.timeout(6000),
      },
    );
    if (insertRes.status === 400) {
      insertRes = await fetch(
        `${supabaseUrl}/rest/v1/articles?on_conflict=slug`,
        {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify({ ...baseInsert, is_breaking: isBreaking }),
          signal: AbortSignal.timeout(6000),
        },
      );
    }
    if (!insertRes.ok) {
      recordLocalCircuitOutcome('supabase', false, `articles_http_${insertRes.status}`);
      return { published: false, reason: `http_${insertRes.status}` };
    }
    recordLocalCircuitOutcome('supabase', true);
    const inserted = (await insertRes.json().catch(() => [])) as Array<{ id?: string }>;
    const articleId = inserted[0]?.id;
    const vJob = articleId
      ? await enqueueApprovedReporterVideoJob(supabaseUrl, headers, articleId, record, actorRole)
      : { queued: false };
    return {
      published: true,
      articleId,
      videoJobQueued: vJob.queued,
      videoJobId: vJob.jobId,
      videoJobStatus: vJob.jobStatus,
      videoIdempotencyKey: vJob.idempotencyKey,
      articlesUncapped: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'network_error';
    recordLocalCircuitOutcome('supabase', false, msg);
    return { published: false, reason: msg };
  }
}

export function saveFieldSubmission(
  entry: {
    id: string;
    reporterName: string;
    locationBn: string;
    headlineBn: string;
    summaryBn: string;
    sourceCitation: string;
    visualType: VisualType;
    mandatoryScreenLabelBn: MandatoryScreenLabelBn | null;
    licenseVerified: boolean;
    licenseProofUrl: string;
    taslCredit: string;
    exifVerified: boolean;
    exifSummary: string;
    c2paStatus: 'valid' | 'absent';
    phashHex: string;
    imagePreviewUrl: string;
    policyPassed: boolean;
    policyViolations: string[];
    reviewStatus?: UnifiedReviewStatus;
    reviewedByRole?: string | null;
    reviewedAtUtc?: number | null;
    reviewNote?: string | null;
    aiMissingFields?: string[];
    aiFeedbackBn?: string | null;
    aiScore?: number | null;
    needsInfoAtUtc?: number | null;
    supabaseReportId?: string | null;
    requiresAuthorityApproval?: boolean;
    mediaKind?: 'image' | 'video' | 'mixed';
    videoUrl?: string | null;
    videoStoragePath?: string | null;
    videoMimeType?: string | null;
    videoSizeBytes?: number | null;
    videoDurationSec?: number | null;
    isBreaking?: boolean;
    parentRef?: string | null;
    updateSeq?: number;
    publicMediaUrl?: string | null;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): FieldSubmissionRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const reviewStatus: UnifiedReviewStatus = entry.reviewStatus ?? 'pending_review';
  const reviewedByRole = entry.reviewedByRole ?? null;
  const reviewedAtUtc = entry.reviewedAtUtc ?? null;
  const reviewNote = entry.reviewNote ?? null;
  const aiMissingFields = entry.aiMissingFields ?? [];
  const aiFeedbackBn = entry.aiFeedbackBn ?? null;
  const aiScore = entry.aiScore ?? null;
  const needsInfoAtUtc = entry.needsInfoAtUtc ?? null;
  const supabaseReportId = entry.supabaseReportId ?? null;
  const requiresAuthorityApproval = Boolean(entry.requiresAuthorityApproval);
  const mediaKind = entry.mediaKind ?? 'image';
  const videoUrl = entry.videoUrl ?? null;
  const videoStoragePath = entry.videoStoragePath ?? null;
  const videoMimeType = entry.videoMimeType ?? null;
  const videoSizeBytes = entry.videoSizeBytes ?? null;
  const videoDurationSec = entry.videoDurationSec ?? null;
  const isBreaking = Boolean(entry.isBreaking);
  const parentRef = entry.parentRef?.trim() || null;
  const updateSeq = Math.max(1, Math.round(entry.updateSeq ?? 1));
  const publicMediaUrl =
    entry.publicMediaUrl?.trim() ||
    (entry.imagePreviewUrl.startsWith('https://') ? entry.imagePreviewUrl : null);

  db.prepare(
    `INSERT OR REPLACE INTO field_submissions
     (id, tenant_id, reporter_name, location_bn, headline_bn, summary_bn, source_citation, visual_type, mandatory_screen_label_bn,
      license_verified, license_proof_url, tasl_credit, exif_verified, exif_summary, c2pa_status, phash_hex, image_preview_url,
      policy_passed, policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note,
      ai_missing_fields_json, ai_feedback_bn, ai_score, needs_info_at_utc, supabase_report_id, requires_authority_approval,
      media_kind, video_url, video_storage_path, video_mime_type, video_size_bytes, video_duration_sec,
      is_breaking, parent_ref, update_seq, public_media_url, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    safeTenantId,
    entry.reporterName,
    entry.locationBn,
    entry.headlineBn,
    entry.summaryBn,
    entry.sourceCitation,
    entry.visualType,
    entry.mandatoryScreenLabelBn,
    entry.licenseVerified ? 1 : 0,
    entry.licenseProofUrl,
    entry.taslCredit,
    entry.exifVerified ? 1 : 0,
    entry.exifSummary,
    entry.c2paStatus,
    entry.phashHex,
    entry.imagePreviewUrl,
    entry.policyPassed ? 1 : 0,
    JSON.stringify(entry.policyViolations),
    reviewStatus,
    reviewedByRole,
    reviewedAtUtc,
    reviewNote,
    JSON.stringify(aiMissingFields),
    aiFeedbackBn,
    aiScore,
    needsInfoAtUtc,
    supabaseReportId,
    requiresAuthorityApproval ? 1 : 0,
    mediaKind,
    videoUrl,
    videoStoragePath,
    videoMimeType,
    videoSizeBytes,
    videoDurationSec,
    isBreaking ? 1 : 0,
    parentRef,
    updateSeq,
    publicMediaUrl,
    now,
  );

  void mirrorUpsertToCloud(
    'field_submissions',
    'id',
    {
      id: entry.id,
      tenant_id: safeTenantId,
      reporter_name: entry.reporterName,
      location_bn: entry.locationBn,
      headline_bn: entry.headlineBn,
      summary_bn: entry.summaryBn,
      source_citation: entry.sourceCitation,
      visual_type: entry.visualType,
      mandatory_screen_label_bn: entry.mandatoryScreenLabelBn,
      license_verified: entry.licenseVerified,
      license_proof_url: entry.licenseProofUrl,
      tasl_credit: entry.taslCredit,
      exif_verified: entry.exifVerified,
      exif_summary: entry.exifSummary,
      c2pa_status: entry.c2paStatus,
      phash_hex: entry.phashHex,
      image_preview_url: entry.imagePreviewUrl,
      policy_passed: entry.policyPassed,
      policy_violations_json: entry.policyViolations,
      review_status: reviewStatus,
      reviewed_by_role: reviewedByRole,
      reviewed_at_utc: reviewedAtUtc,
      review_note: reviewNote,
      created_at_utc: now,
    },
    safeTenantId,
  );

  return {
    ...entry,
    reviewStatus,
    reviewedByRole,
    reviewedAtUtc: reviewedAtUtc ? new Date(reviewedAtUtc).toISOString() : null,
    reviewNote,
    aiMissingFields,
    aiFeedbackBn,
    aiScore,
    needsInfoAtUtc: needsInfoAtUtc ? new Date(needsInfoAtUtc).toISOString() : null,
    supabaseReportId,
    requiresAuthorityApproval,
    mediaKind,
    videoUrl,
    videoStoragePath,
    videoMimeType,
    videoSizeBytes,
    videoDurationSec,
    isBreaking,
    parentRef,
    updateSeq,
    publicMediaUrl,
    syncStatus: 'synced',
    createdAtUtc: new Date(now).toISOString(),
  };
}

export function setFieldSubmissionReviewStatus(
  id: string,
  reviewStatus: UnifiedReviewStatus,
  reviewedByRole: string,
  reviewNote: string = '',
  tenantId: string = DEFAULT_DB_TENANT_ID,
  options: { requireUnlocked?: boolean } = {},
): FieldSubmissionRecord | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cleanId = id.trim();
  if (!cleanId) return null;
  const now = Date.now();
  // Optimistic lock prevents double-publish / conflicting approval between Studio and Admin.
  const sql = options.requireUnlocked
    ? `UPDATE field_submissions
       SET review_status = ?, reviewed_by_role = ?, reviewed_at_utc = ?, review_note = ?
       WHERE id = ? AND tenant_id = ? AND review_status NOT IN ('approved', 'rejected')`
    : `UPDATE field_submissions
       SET review_status = ?, reviewed_by_role = ?, reviewed_at_utc = ?, review_note = ?
       WHERE id = ? AND tenant_id = ?`;
  const res = db
    .prepare(sql)
    .run(reviewStatus, reviewedByRole, now, reviewNote.trim().slice(0, 500), cleanId, safeTenantId);
  if (!res.changes) return null;
  const updated = listFieldSubmissions(200, safeTenantId).find((item) => item.id === cleanId) ?? null;
  if (updated) {
    void mirrorUpsertToCloud(
      'field_submissions',
      'id',
      {
        id: updated.id,
        tenant_id: safeTenantId,
        reporter_name: updated.reporterName,
        location_bn: updated.locationBn,
        headline_bn: updated.headlineBn,
        summary_bn: updated.summaryBn,
        source_citation: updated.sourceCitation,
        visual_type: updated.visualType,
        mandatory_screen_label_bn: updated.mandatoryScreenLabelBn,
        license_verified: updated.licenseVerified,
        license_proof_url: updated.licenseProofUrl,
        tasl_credit: updated.taslCredit,
        exif_verified: updated.exifVerified,
        exif_summary: updated.exifSummary,
        c2pa_status: updated.c2paStatus,
        phash_hex: updated.phashHex,
        image_preview_url: updated.imagePreviewUrl,
        policy_passed: updated.policyPassed,
        policy_violations_json: updated.policyViolations,
        review_status: updated.reviewStatus,
        reviewed_by_role: updated.reviewedByRole ?? null,
        reviewed_at_utc: now,
        review_note: updated.reviewNote ?? null,
        created_at_utc: Date.parse(updated.createdAtUtc) || now,
      },
      safeTenantId,
    );
  }
  return updated;
}

export function listFieldSubmissions(
  limit = 30,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): FieldSubmissionRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, reporter_name, location_bn, headline_bn, summary_bn, source_citation, visual_type, mandatory_screen_label_bn,
              license_verified, license_proof_url, tasl_credit, exif_verified, exif_summary, c2pa_status, phash_hex, image_preview_url,
              policy_passed, policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note,
              ai_missing_fields_json, ai_feedback_bn, ai_score, needs_info_at_utc, supabase_report_id, requires_authority_approval,
              media_kind, video_url, video_storage_path, video_mime_type, video_size_bytes, video_duration_sec,
              is_breaking, parent_ref, update_seq, public_media_url, created_at_utc
       FROM field_submissions
       WHERE tenant_id = ?
       ORDER BY is_breaking DESC, created_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    reporter_name: string;
    location_bn: string;
    headline_bn: string;
    summary_bn: string;
    source_citation: string;
    visual_type: VisualType;
    mandatory_screen_label_bn: MandatoryScreenLabelBn | null;
    license_verified: number;
    license_proof_url: string;
    tasl_credit: string;
    exif_verified: number;
    exif_summary: string;
    c2pa_status: 'valid' | 'absent';
    phash_hex: string;
    image_preview_url: string;
    policy_passed: number;
    policy_violations_json: string;
    review_status: UnifiedReviewStatus | null;
    reviewed_by_role: string | null;
    reviewed_at_utc: number | null;
    review_note: string | null;
    ai_missing_fields_json: string | null;
    ai_feedback_bn: string | null;
    ai_score: number | null;
    needs_info_at_utc: number | null;
    supabase_report_id: string | null;
    requires_authority_approval: number | null;
    media_kind: 'image' | 'video' | 'mixed' | null;
    video_url: string | null;
    video_storage_path: string | null;
    video_mime_type: string | null;
    video_size_bytes: number | null;
    video_duration_sec: number | null;
    is_breaking: number | null;
    parent_ref: string | null;
    update_seq: number | null;
    public_media_url: string | null;
    created_at_utc: number;
  }>;

  return rows.map((r) => {
    let parsedMissing: string[] = [];
    try {
      const raw = JSON.parse(r.ai_missing_fields_json ?? '[]');
      if (Array.isArray(raw)) parsedMissing = raw.map((x) => String(x));
    } catch {
      parsedMissing = [];
    }
    return {
      id: r.id,
      reporterName: r.reporter_name,
      locationBn: r.location_bn,
      headlineBn: r.headline_bn,
      summaryBn: r.summary_bn,
      sourceCitation: r.source_citation,
      visualType: r.visual_type,
      mandatoryScreenLabelBn: r.mandatory_screen_label_bn,
      licenseVerified: Boolean(r.license_verified),
      licenseProofUrl: r.license_proof_url,
      taslCredit: r.tasl_credit,
      exifVerified: Boolean(r.exif_verified),
      exifSummary: r.exif_summary,
      c2paStatus: r.c2pa_status,
      phashHex: r.phash_hex,
      imagePreviewUrl: r.image_preview_url,
      policyPassed: Boolean(r.policy_passed),
      policyViolations: JSON.parse(r.policy_violations_json),
      reviewStatus: r.review_status ?? 'pending_human_approval',
      reviewedByRole: r.reviewed_by_role,
      reviewedAtUtc: r.reviewed_at_utc ? new Date(r.reviewed_at_utc).toISOString() : null,
      reviewNote: r.review_note,
      aiMissingFields: parsedMissing,
      aiFeedbackBn: r.ai_feedback_bn ?? null,
      aiScore: r.ai_score ?? null,
      needsInfoAtUtc: r.needs_info_at_utc ? new Date(r.needs_info_at_utc).toISOString() : null,
      supabaseReportId: r.supabase_report_id ?? null,
      requiresAuthorityApproval: Boolean(r.requires_authority_approval),
      mediaKind: r.media_kind ?? 'image',
      videoUrl: r.video_url ?? null,
      videoStoragePath: r.video_storage_path ?? null,
      videoMimeType: r.video_mime_type ?? null,
      videoSizeBytes: r.video_size_bytes ?? null,
      videoDurationSec: r.video_duration_sec ?? null,
      isBreaking: Boolean(r.is_breaking),
      parentRef: r.parent_ref ?? null,
      updateSeq: r.update_seq ?? 1,
      publicMediaUrl: r.public_media_url ?? null,
      syncStatus: 'synced',
      createdAtUtc: new Date(r.created_at_utc).toISOString(),
    };
  });
}

// Seed initial field desk assets on disk + flagship DB if empty
const seedSubmissionCount = db
  .prepare(`SELECT COUNT(*) AS cnt FROM field_submissions WHERE tenant_id = ?`)
  .get(DEFAULT_DB_TENANT_ID) as { cnt: number };

if (seedSubmissionCount.cnt === 0) {
  const sampleSrc = path.resolve(
    process.cwd(),
    'src/assets/images/chittagong_port_dawn_1797377646183.jpg',
  );
  const sampleDest = path.join(MEDIA_DIR, 'seed_field_port.jpg');
  if (fs.existsSync(sampleSrc) && !fs.existsSync(sampleDest)) {
    fs.copyFileSync(sampleSrc, sampleDest);
  }
  saveFieldSubmission(
    {
      id: 'field_seed_ctg_01',
      reporterName: 'মাহমুদুল হাসান (চট্টগ্রাম ব্যুরো)',
      locationBn: 'চট্টগ্রাম বন্দর, বাংলাদেশ',
      headlineBn: 'চট্টগ্রাম বন্দরে নতুন কনটেইনার স্ক্যানার ও অটোমেটেড টার্মিনাল কার্যক্রম শুরু',
      summaryBn:
        'বন্দর কর্তৃপক্ষ জানিয়েছে, নতুন অটোমেটেড গেট চালুর ফলে পণ্য খালাসের সময় শতকরা বাইশ ভাগ কমে আসবে এবং রপ্তানি সূচি আরও দ্রুত হবে।',
      sourceCitation: 'https://banglar-voice-studio.vercel.app/field/chittagong-port-dispatch',
      visualType: 'archive',
      mandatoryScreenLabelBn: 'আর্কাইভ ফুটেজ',
      licenseVerified: true,
      licenseProofUrl: 'https://commons.wikimedia.org/wiki/File:Chittagong_Port_Container_Terminal.jpg',
      taslCredit: 'Chittagong Port Dawn | BVAI Field Bureau | Wikimedia Commons | CC-BY-4.0',
      exifVerified: true,
      exifSummary: 'Camera: Sony ILCE-7M4 | Date: 2026-12-15 | GPS: Verified',
      c2paStatus: 'valid',
      phashHex: 'a4c8e291b3f04d12',
      imagePreviewUrl: '/api/media/seed_field_port.jpg',
      policyPassed: true,
      policyViolations: [],
      reviewStatus: 'approved',
      reviewedByRole: 'Editor-in-Chief',
      reviewedAtUtc: nowUtc,
      reviewNote: 'Flagship verified seed asset',
    },
    DEFAULT_DB_TENANT_ID,
  );
}

// ============================================================================
// PUBLIC PORTAL DATASETS (Articles, YouTube-Only Videos, E-Paper, Newsletter)
// + AI VAULT KEYS + SOCIAL PUBLISH LOGS + STAFF PASSCODE CONFIG
// ============================================================================

export function upsertPublicArticle(
  article: PublicArticleRecord & { createdAtUtcMs?: number },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const createdMs = article.createdAtUtcMs ?? Date.now();
  const bodyJson = JSON.stringify(article.bodyParagraphs);
  const titleEn = article.headlineEn?.trim() || null;
  const deckEn = article.deckEn?.trim() || null;
  const contentEn =
    article.bodyParagraphsEn && article.bodyParagraphsEn.length > 0
      ? article.bodyParagraphsEn.join('\n\n')
      : null;
  db.prepare(
    `INSERT OR REPLACE INTO articles
     (id, tenant_id, slug, category, headline_bn, deck_bn, body_paragraphs_json, title_en, deck_en, content_en, image_url, image_alt, caption_bn, photo_credit,
      aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label,
      anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    article.id,
    safeTenantId,
    article.slug,
    article.category,
    article.headline,
    article.deck,
    bodyJson,
    titleEn,
    deckEn,
    contentEn,
    article.imageUrl,
    article.imageAlt,
    article.captionBn,
    article.photoCredit,
    article.aspectRatio,
    article.imageWidth,
    article.imageHeight,
    article.publishedLabel,
    article.readMinutes,
    article.audioDurationSec,
    article.audioDurationLabel,
    article.anchorScriptBn,
    article.sourceName,
    article.sourceUrl,
    article.isBreaking ? 1 : 0,
    article.audioUrl ?? null,
    article.screenLabelBn ?? null,
    createdMs,
  );

  void mirrorUpsertToCloud(
    'articles',
    'id',
    {
      id: article.id,
      tenant_id: safeTenantId,
      slug: article.slug,
      category: article.category,
      headline_bn: article.headline,
      deck_bn: article.deck,
      body_paragraphs_json: article.bodyParagraphs,
      image_url: article.imageUrl,
      image_alt: article.imageAlt,
      caption_bn: article.captionBn,
      photo_credit: article.photoCredit,
      aspect_ratio: article.aspectRatio,
      image_width: article.imageWidth,
      image_height: article.imageHeight,
      published_label: article.publishedLabel,
      read_minutes: article.readMinutes,
      audio_duration_sec: article.audioDurationSec,
      audio_duration_label: article.audioDurationLabel,
      anchor_script_bn: article.anchorScriptBn,
      source_name: article.sourceName,
      source_url: article.sourceUrl,
      is_breaking: Boolean(article.isBreaking),
      audio_url: article.audioUrl ?? null,
      screen_label_bn: article.screenLabelBn ?? null,
      created_at_utc: createdMs,
    },
    safeTenantId,
  );
}

export function listPublicArticleTimestamps(
  limit = 100,
  tenantId: string = DEFAULT_DB_TENANT_ID,
  offset = 0,
  excludeStarterContent = false,
): Record<string, string> {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const starterFilter = excludeStarterContent
    ? `AND id NOT IN (${STARTER_ARTICLE_IDS.map(() => '?').join(', ')})`
    : '';
  const rows = db
    .prepare(
      `SELECT id, slug, created_at_utc FROM articles WHERE tenant_id = ? ${starterFilter} ORDER BY created_at_utc DESC, rowid DESC LIMIT ? OFFSET ?`,
    )
    .all(
      safeTenantId,
      ...(excludeStarterContent ? STARTER_ARTICLE_IDS : []),
      limit,
      offset,
    ) as Array<{ id: string; slug: string; created_at_utc: number }>;
  const map: Record<string, string> = {};
  for (const r of rows) {
    const ms = Number(r.created_at_utc);
    if (!Number.isFinite(ms) || ms <= 0) continue;
    const iso = new Date(ms).toISOString();
    map[r.id] = iso;
    map[r.slug] = iso;
  }
  return map;
}

const JUNK_WIKIMEDIA_URL_RE =
  /(?:\.(?:pdf|djvu|svg|tif|tiff)(?:\?|$|\/)|soton[-_ ]?watson|narcotics[_ ]and[_ ]u\.?s\.?[_ ]policy|coat[_ ]of[_ ]arms|blank[_ ]map|locator[_ ]map|flag[_ ]of[_ ]|signature[_ ]of)/i;

const FOREIGN_SOURCE_RE =
  /(bbc|guardian|hindu|france\s*24|\bdw\b|\bnpr\b|al\s*jazeera|reuters|associated\s*press|\bap\b|cnn|nytimes|new york times|washington post)/i;

const BANGLADESH_LOCAL_RE =
  /(বাংলাদেশ|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ|মেট্রোরেল|পদ্মা সেতু|শেখ হাসিনা|অন্তর্বর্তীকালীন সরকার)/;

const FOREIGN_TOPIC_RE =
  /(ট্রাম্প|ইউক্রেন|পাকিস্তান|সিঙ্গাপুর|বোটসোয়ানা|অ্যান্ডি বার্নহাম|স্কটল্যান্ড|ইসরায়েল|ইসরায়েল|গাজা|যুক্তরাষ্ট্র|ফ্র্যাঙ্কি ভ্যালি|তালিবান|তালেবান|ইরান|রাশিয়া|রাশিয়া|চীন|জাপান|ব্রিটেন|যুক্তরাজ্য|ফ্রান্স|জার্মানি|ইউরোপ|আফ্রিকা)/;

function formatPublishedLabelBn(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  try {
    const dt = new Date(ms);
    const datePart = new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dt);
    const timePart = new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    return `${datePart}, ${timePart} BST`;
  } catch {
    return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

function inferEditorialCategory(
  rawCategory: string,
  sourceName: string,
  headline: string,
): string {
  const cat = String(rawCategory || '').trim();
  const catLower = cat.toLowerCase();
  const isGenericNational = !cat || catLower === 'national' || cat === 'জাতীয়';
  const combinedSource = `${sourceName || ''}`;
  const isBanglaLocal = BANGLADESH_LOCAL_RE.test(headline || '');
  const HEALTH_KEYWORD_RE =
    /(হাসপাতাল|চিকিৎসা|রোগ|রোগী|ওষুধ|টিকা|স্বাস্থ্য|ভাইরাস|ফ্লু|ক্যান্সার|ডাক্তার|ডেঙ্গু|hospital|health|medical|vaccine|virus|flu|disease|doctor|nhs)/i;

  // Prevent mislabeled "health" tags on non-medical stories (e.g., floods or infrastructure projects)
  if ((catLower === 'health' || cat === 'স্বাস্থ্য') && !HEALTH_KEYWORD_RE.test(headline || '') && !/health/i.test(combinedSource)) {
    if (!isBanglaLocal && (FOREIGN_SOURCE_RE.test(combinedSource) || FOREIGN_TOPIC_RE.test(headline || ''))) {
      return 'আন্তর্জাতিক';
    }
    if (/(বন্যা|ঘূর্ণিঝড়|তাপপ্রবাহ|নদী|জলবায়ু|flood|storm|climate)/i.test(headline || '')) {
      return 'জলবায়ু';
    }
    return isBanglaLocal ? 'বাংলাদেশ' : 'আন্তর্জাতিক';
  }

  // Check explicit subject desks FIRST so "BBC Science" -> Science, "NPR Technology" -> Tech.
  if (isGenericNational) {
    if (/science/i.test(combinedSource)) return 'বিজ্ঞান';
    if (/\btech|technology/i.test(combinedSource)) return 'প্রযুক্তি';
    if (/health/i.test(combinedSource)) return 'স্বাস্থ্য';
    if (/sport/i.test(combinedSource)) return 'খেলাধুলা';
    if (/business|econom/i.test(combinedSource)) return 'বাণিজ্য';
    if (/climate|environment/i.test(combinedSource)) return 'জলবায়ু';
    if (!isBanglaLocal && (FOREIGN_SOURCE_RE.test(combinedSource) || FOREIGN_TOPIC_RE.test(headline || ''))) {
      return 'আন্তর্জাতিক';
    }
  }
  if (catLower === 'national') return 'জাতীয়';
  if (catLower === 'international') return 'আন্তর্জাতিক';
  if (catLower === 'world') return 'বিশ্ব';
  if (catLower === 'economy') return 'অর্থনীতি';
  if (catLower === 'business') return 'বাণিজ্য';
  if (catLower === 'tech' || catLower === 'technology') return 'প্রযুক্তি';
  if (catLower === 'science') return 'বিজ্ঞান';
  if (catLower === 'health') return 'স্বাস্থ্য';
  if (catLower === 'climate') return 'জলবায়ু';
  if (catLower === 'politics') return 'রাজনীতি';
  if (catLower === 'sport' || catLower === 'sports') return 'খেলাধুলা';
  if (catLower === 'bangladesh') return 'বাংলাদেশ';
  return cat || 'বাংলাদেশ';
}

function cleanPublicImageUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/\/api\/brand-card(?:\?|$|\/)/i.test(trimmed)) return '';
  if (JUNK_WIKIMEDIA_URL_RE.test(trimmed)) return '';
  return trimmed;
}

export function listPublicArticles(
  limit = 30,
  tenantId: string = DEFAULT_DB_TENANT_ID,
  offset = 0,
  excludeStarterContent = false,
): PublicArticleRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const starterFilter = excludeStarterContent
    ? `AND id NOT IN (${STARTER_ARTICLE_IDS.map(() => '?').join(', ')})`
    : '';
  const rows = db
    .prepare(
      `SELECT id, slug, category, headline_bn, deck_bn, body_paragraphs_json, title_en, deck_en, content_en, image_url, image_alt, caption_bn, photo_credit,
              aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label,
              anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc
       FROM articles
       WHERE tenant_id = ? ${starterFilter}
       ORDER BY created_at_utc DESC
       LIMIT ? OFFSET ?`,
    )
    .all(
      safeTenantId,
      ...(excludeStarterContent ? STARTER_ARTICLE_IDS : []),
      limit,
      offset,
    ) as Array<{
    id: string;
    slug: string;
    category: string;
    headline_bn: string;
    deck_bn: string;
    body_paragraphs_json: string;
    title_en: string | null;
    deck_en: string | null;
    content_en: string | null;
    image_url: string;
    image_alt: string;
    caption_bn: string;
    photo_credit: string;
    aspect_ratio: '16:9' | '3:2';
    image_width: number;
    image_height: number;
    published_label: string;
    read_minutes: string;
    audio_duration_sec: number;
    audio_duration_label: string;
    anchor_script_bn: string;
    source_name: string;
    source_url: string;
    is_breaking: number;
    audio_url: string | null;
    screen_label_bn: string | null;
    created_at_utc: number;
  }>;

  const stripCreditLeak = (text: string): string =>
    String(text || '')
      .replace(/\(\s*Image\s+credit:[^)]*\)?/gi, '')
      .replace(/^\s*সূত্র\s*:\s*.*https?:\/\/\S+.*$/gim, '')
      .replace(/সূত্র\s*:\s*[^\n]*?https?:\/\/\S+/gi, '')
      // Strip leaked Prothom Alo / BDNews navigation & byline chrome
      .replace(/(?:^|\s)(?:Login\s+)?খুঁজুন\s+ই-পেপার\s+Eng\s+Login(?:\s+(?:জেলা|রাজনীতি|বাংলাদেশ|আন্তর্জাতিক|খেলা|বিনোদন|বাণিজ্য|চাকরি|মতামত|প্রযুক্তি|বিশ্ব|জীবনযাপন|অপরাধ))?/gi, ' ')
      .replace(/\s+(?:নিজস্ব\s+প্রতিবেদক|প্রতিনিধি|স্টাফ\s+করেসপন্ডেন্ট|অনলাইন\s+ডেস্ক)(?:\s+[\u0980-\u09FF]{2,20}){0,3}(?:\s+প্রকাশ\s*:\s*[^\n।]+)?/g, ' ')
      .replace(/\bপ্রকাশ\s*:\s*[\d০-৯]{1,2}\s+[\u0980-\u09FF]+\s+[\d০-৯]{4},?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2}(?:\s*আপডেট\s*:?\s*[^\n।]+)?/g, ' ')
      .replace(/:?\s*[\d০-৯]{1,2}\s+(?:জানুয়ারি|জানুয়ারি|ফেব্রুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর),?\s*[\d০-৯]{4}(?:,?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2})?/g, ' ')
      .replace(/(?:^|\s)ছবি\s*:\s*[^\n।]{0,50}/g, ' ')
      .replace(/(?:^|[।\s])(?:বাঁ|ডান|বাম)\s+থেকে\s+[^\n।]{2,80}/g, ' ')
      .replace(/\s*(?:ফাইল\s+ছবি|সংগৃহীত(?:\s+প্রথম)?)\s*/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();

  const deriveAudioDuration = (
    rawSec: number,
    rawLabel: string,
    bodyParas: string[],
  ): { sec: number; label: string } => {
    const trimmedLabel = String(rawLabel || '').trim();
    if (Number.isFinite(rawSec) && rawSec > 0 && rawSec !== 60 && trimmedLabel) {
      return { sec: rawSec, label: trimmedLabel };
    }
    const words = bodyParas.join(' ').trim().split(/\s+/).filter(Boolean).length;
    if (words < 30) return { sec: rawSec || 60, label: trimmedLabel || '০১:০০' };
    const estSec = Math.max(45, Math.min(240, Math.round(words / 2.2)));
    const mm = String(Math.floor(estSec / 60)).padStart(2, '0');
    const ss = String(estSec % 60).padStart(2, '0');
    const toBn = (s: string) => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
    return { sec: estSec, label: `${toBn(mm)}:${toBn(ss)}` };
  };

  const parseStoredEnglish = (
    headlineBn: string,
    titleEnRaw: string | null,
    deckEnRaw: string | null,
    contentEnRaw: string | null,
  ) => {
    const titleEn = String(titleEnRaw || '').trim();
    const hasDistinctEnglish =
      Boolean(titleEn) &&
      titleEn !== headlineBn &&
      !/[\u0980-\u09FF]{3,}/.test(titleEn);
    if (!hasDistinctEnglish) return {};
    const bodyParagraphsEn = String(contentEnRaw || '')
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean);
    const deckEn = String(deckEnRaw || '').trim() || (bodyParagraphsEn[0]?.slice(0, 220) ?? '');
    return {
      headlineEn: titleEn,
      ...(deckEn ? { deckEn } : {}),
      ...(bodyParagraphsEn.length > 0 ? { bodyParagraphsEn } : {}),
    };
  };

  const seenHeadlines: Array<{ tokens: Set<string>; nums: Set<string> }> = [];
  const bnToAsciiDigits = (s: string) =>
    s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  const tokenizeHeadline = (h: string): { tokens: Set<string>; nums: Set<string> } => {
    const normalized = bnToAsciiDigits(h.toLowerCase()).replace(/[^\p{L}\p{N}\s]+/gu, ' ');
    const words = normalized.split(/\s+/).filter((t) => t.length >= 2);
    const nums = new Set(words.filter((t) => /^\d+$/.test(t) && t.length >= 2));
    // Prefix-stem Bengali/Latin words to 4 chars so inflections (বন্যায়/বন্যার) match
    const tokens = new Set(
      words.map((w) => (/^\d+$/.test(w) ? w : w.length > 4 ? w.slice(0, 4) : w)),
    );
    return { tokens, nums };
  };
  const isDuplicateHeadline = (h: string): boolean => {
    const cur = tokenizeHeadline(h);
    if (cur.tokens.size < 3) return false;
    for (const prev of seenHeadlines) {
      let overlap = 0;
      for (const t of cur.tokens) if (prev.tokens.has(t)) overlap += 1;
      const union = cur.tokens.size + prev.tokens.size - overlap;
      let numOverlap = 0;
      for (const n of cur.nums) if (prev.nums.has(n)) numOverlap += 1;
      if (union > 0 && (overlap / union >= 0.45 || (numOverlap >= 1 && overlap >= 3))) {
        return true;
      }
    }
    seenHeadlines.push(cur);
    return false;
  };

  return rows
    .filter((r) => /[\u0980-\u09FF]/.test(String(r.headline_bn || '')))
    .filter((r) => !isDuplicateHeadline(stripCreditLeak(r.headline_bn)))
    .map((r) => {
      const createdMs = Number(r.created_at_utc);
      const publishedAt =
        Number.isFinite(createdMs) && createdMs > 0 ? new Date(createdMs).toISOString() : undefined;
      const cleanHeadline = stripCreditLeak(r.headline_bn);
      const cleanBody = parseParagraphsField(
        (r as any).body_paragraphs_json ?? (r as any).body_paragraphs ?? (r as any).bodyParagraphs,
      )
        .map(stripCreditLeak)
        .filter(Boolean);
      const cleanDeckCandidate = stripCreditLeak(r.deck_bn);
      const cleanDeckRaw =
        cleanHeadline && cleanDeckCandidate.startsWith(cleanHeadline)
          ? cleanDeckCandidate.slice(cleanHeadline.length).replace(/^[\s:：—–\-।,]+/, '').trim()
          : cleanDeckCandidate;
      const cleanDeck =
        cleanDeckRaw.length >= 25
          ? cleanDeckRaw
          : (cleanBody[0]?.slice(0, 220) ?? cleanDeckCandidate);
      const audioMeta = deriveAudioDuration(
        Number(r.audio_duration_sec),
        r.audio_duration_label,
        cleanBody,
      );
      return {
        id: r.id,
        slug: r.slug,
        category: inferEditorialCategory(r.category, r.source_name, cleanHeadline),
        headline: cleanHeadline,
        deck: cleanDeck,
        bodyParagraphs: cleanBody,
        ...parseStoredEnglish(cleanHeadline, r.title_en, r.deck_en, r.content_en),
        imageUrl: cleanPublicImageUrl(r.image_url),
        imageAlt: r.image_alt,
        captionBn: r.caption_bn,
        photoCredit: r.photo_credit,
        aspectRatio: r.aspect_ratio,
        imageWidth: r.image_width,
        imageHeight: r.image_height,
        publishedAt,
        publishedLabel: String(r.published_label || '').trim() || formatPublishedLabelBn(createdMs),
        readMinutes: r.read_minutes,
        audioDurationSec: audioMeta.sec,
        audioDurationLabel: audioMeta.label,
        anchorScriptBn: r.anchor_script_bn,
        sourceName: r.source_name,
        sourceUrl: r.source_url,
        isBreaking: Boolean(r.is_breaking),
        audioUrl: r.audio_url,
        screenLabelBn: r.screen_label_bn,
      };
    });
}

export function getPublicArticleBySlug(
  slugOrId: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): PublicArticleRecord | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const key = slugOrId.trim();
  if (!key) return null;
  const r = db
    .prepare(
      `SELECT id, slug, category, headline_bn, deck_bn, body_paragraphs_json, title_en, deck_en, content_en, image_url, image_alt, caption_bn, photo_credit,
              aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label,
              anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc
       FROM articles
       WHERE tenant_id = ?
         AND id NOT IN (${STARTER_ARTICLE_IDS.map(() => '?').join(', ')})
         AND (slug = ? OR id = ?)
       LIMIT 1`,
    )
    .get(safeTenantId, ...STARTER_ARTICLE_IDS, key, key) as
    | {
        id: string;
        slug: string;
        category: string;
        headline_bn: string;
        deck_bn: string;
        body_paragraphs_json: string;
        title_en: string | null;
        deck_en: string | null;
        content_en: string | null;
        image_url: string;
        image_alt: string;
        caption_bn: string;
        photo_credit: string;
        aspect_ratio: '16:9' | '3:2';
        image_width: number;
        image_height: number;
        published_label: string;
        read_minutes: string;
        audio_duration_sec: number;
        audio_duration_label: string;
        anchor_script_bn: string;
        source_name: string;
        source_url: string;
        is_breaking: number;
        audio_url: string | null;
        screen_label_bn: string | null;
        created_at_utc: number;
      }
    | undefined;
  if (!r) return null;
  const stripLeak = (p: string) =>
    String(p || '')
      .replace(/\(\s*Image\s+credit:[^)]*\)?/gi, '')
      .replace(/^\s*সূত্র\s*:\s*.*https?:\/\/\S+.*$/gim, '')
      .replace(/সূত্র\s*:\s*[^\n]*?https?:\/\/\S+/gi, '')
      .replace(/(?:^|\s)(?:Login\s+)?খুঁজুন\s+ই-পেপার\s+Eng\s+Login(?:\s+(?:জেলা|রাজনীতি|বাংলাদেশ|আন্তর্জাতিক|খেলা|বিনোদন|বাণিজ্য|চাকরি|মতামত|প্রযুক্তি|বিশ্ব|জীবনযাপন|অপরাধ))?/gi, ' ')
      .replace(/\s+(?:নিজস্ব\s+প্রতিবেদক|প্রতিনিধি|স্টাফ\s+করেসপন্ডেন্ট|অনলাইন\s+ডেস্ক)(?:\s+[\u0980-\u09FF]{2,20}){0,3}(?:\s+প্রকাশ\s*:\s*[^\n।]+)?/g, ' ')
      .replace(/\bপ্রকাশ\s*:\s*[\d০-৯]{1,2}\s+[\u0980-\u09FF]+\s+[\d০-৯]{4},?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2}(?:\s*আপডেট\s*:?\s*[^\n।]+)?/g, ' ')
      .replace(/:?\s*[\d০-৯]{1,2}\s+(?:জানুয়ারি|জানুয়ারি|ফেব্রুয়ারি|ফেব্রুয়ারি|মার্চ|এপ্রিল|মে|জুন|জুলাই|আগস্ট|সেপ্টেম্বর|অক্টোবর|নভেম্বর|ডিসেম্বর),?\s*[\d০-৯]{4}(?:,?\s*[\d০-৯]{1,2}\s*:\s*[\d০-৯]{2})?/g, ' ')
      .replace(/(?:^|\s)ছবি\s*:\s*[^\n।]{0,50}/g, ' ')
      .replace(/(?:^|[।\s])(?:বাঁ|ডান|বাম)\s+থেকে\s+[^\n।]{2,80}/g, ' ')
      .replace(/\s*(?:ফাইল\s+ছবি|সংগৃহীত(?:\s+প্রথম)?)\s*/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
  const createdMs = Number(r.created_at_utc);
  const publishedAt =
    Number.isFinite(createdMs) && createdMs > 0 ? new Date(createdMs).toISOString() : undefined;
  const cleanHeadline = stripLeak(r.headline_bn);
  const cleanBody = parseParagraphsField(
    (r as any).body_paragraphs_json ?? (r as any).body_paragraphs ?? (r as any).bodyParagraphs,
  )
    .map(stripLeak)
    .filter(Boolean);
  const rawEstWords = cleanBody.join(' ').trim().split(/\s+/).filter(Boolean).length;
  const estSec =
    Number.isFinite(r.audio_duration_sec) && r.audio_duration_sec > 0 && r.audio_duration_sec !== 60
      ? r.audio_duration_sec
      : rawEstWords >= 30
        ? Math.max(45, Math.min(240, Math.round(rawEstWords / 2.2)))
        : 60;
  const toBn = (s: string) => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
  const estLabel =
    Number.isFinite(r.audio_duration_sec) && r.audio_duration_sec > 0 && r.audio_duration_sec !== 60 && r.audio_duration_label
      ? r.audio_duration_label
      : `${toBn(String(Math.floor(estSec / 60)).padStart(2, '0'))}:${toBn(String(estSec % 60).padStart(2, '0'))}`;
  const titleEn = String(r.title_en || '').trim();
  const hasDistinctEnglish =
    Boolean(titleEn) &&
    titleEn !== cleanHeadline &&
    !/[\u0980-\u09FF]{3,}/.test(titleEn);
  const bodyParagraphsEn = hasDistinctEnglish
    ? String(r.content_en || '')
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
    : [];
  const deckEn = hasDistinctEnglish
    ? String(r.deck_en || '').trim() || (bodyParagraphsEn[0]?.slice(0, 220) ?? '')
    : '';
  return {
    id: r.id,
    slug: r.slug,
    category: inferEditorialCategory(r.category, r.source_name, cleanHeadline),
    headline: cleanHeadline,
    deck: stripLeak(r.deck_bn) || (cleanBody[0]?.slice(0, 220) ?? ''),
    bodyParagraphs: cleanBody,
    ...(hasDistinctEnglish ? { headlineEn: titleEn } : {}),
    ...(deckEn ? { deckEn } : {}),
    ...(bodyParagraphsEn.length > 0 ? { bodyParagraphsEn } : {}),
    imageUrl: cleanPublicImageUrl(r.image_url),
    imageAlt: r.image_alt,
    captionBn: r.caption_bn,
    photoCredit: r.photo_credit,
    aspectRatio: r.aspect_ratio,
    imageWidth: r.image_width,
    imageHeight: r.image_height,
    publishedAt,
    publishedLabel: String(r.published_label || '').trim() || formatPublishedLabelBn(createdMs),
    readMinutes: r.read_minutes,
    audioDurationSec: estSec,
    audioDurationLabel: estLabel,
    anchorScriptBn: r.anchor_script_bn,
    sourceName: r.source_name,
    sourceUrl: r.source_url,
    isBreaking: Boolean(r.is_breaking),
    audioUrl: r.audio_url,
    screenLabelBn: r.screen_label_bn,
  };
}

export function saveArticleEnglishTranslation(
  articleId: string,
  headlineEn: string,
  deckEn: string,
  bodyParagraphsEn: string[],
  tenantId: string = DEFAULT_DB_TENANT_ID,
): void {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cleanTitle = headlineEn.trim();
  if (!cleanTitle) return;
  const cleanDeck = deckEn.trim();
  const cleanContent = bodyParagraphsEn
    .map((p) => p.trim())
    .filter(Boolean)
    .join('\n\n');
  db.prepare(
    `UPDATE articles SET title_en = ?, deck_en = ?, content_en = ? WHERE tenant_id = ? AND id = ?`,
  ).run(cleanTitle, cleanDeck || null, cleanContent || null, safeTenantId, articleId);
}

export function upsertYouTubeVideo(
  video: Omit<YouTubeVideoRecord, 'createdAtUtc'> & { createdAtUtcMs?: number },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): YouTubeVideoRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  if (DEMO_YOUTUBE_VIDEO_ID_SET.has(video.youtubeVideoId.trim())) {
    throw new Error(`Refusing to publish known demo YouTube ID "${video.youtubeVideoId}".`);
  }
  if (!isValidYoutubeVideoId(video.youtubeVideoId)) {
    throw new Error(`Invalid YouTube-only youtube_video_id "${video.youtubeVideoId}".`);
  }
  const now = video.createdAtUtcMs ?? Date.now();
  // Remove duplicate hydrated rows (e.g. UUID row from Supabase vs yt-<id> row from YouTube API)
  db.prepare(
    `DELETE FROM videos WHERE tenant_id = ? AND youtube_video_id = ? AND id <> ?`,
  ).run(safeTenantId, video.youtubeVideoId, video.id);
  db.prepare(
    `INSERT OR REPLACE INTO videos
     (id, tenant_id, youtube_video_id, title_bn, category, duration_label, screen_label_bn, tasl_credit, published_at_label, sort_order, is_featured, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    video.id,
    safeTenantId,
    video.youtubeVideoId,
    video.titleBn,
    video.category,
    video.durationLabel,
    video.screenLabelBn,
    video.taslCredit,
    video.publishedAtLabel,
    video.sortOrder,
    video.isFeatured ? 1 : 0,
    now,
  );

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const cloudVideoId = UUID_RE.test(video.id)
    ? video.id
    : (() => {
        const hex = crypto
          .createHash('sha256')
          .update(`banglar-voice-video:${safeTenantId}:${video.youtubeVideoId}`)
          .digest('hex');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      })();

  void mirrorUpsertToCloud(
    'videos',
    'youtube_id',
    {
      id: cloudVideoId,
      tenant_id: safeTenantId,
      youtube_id: video.youtubeVideoId,
      youtube_video_id: video.youtubeVideoId,
      title_bn: video.titleBn,
      category: video.category,
      duration_label: video.durationLabel,
      screen_label_bn: video.screenLabelBn,
      tasl_credit: video.taslCredit,
      published_at_label: video.publishedAtLabel,
      sort_order: video.sortOrder,
      is_featured: video.isFeatured,
      created_at_utc: now,
    },
    safeTenantId,
  );

  return {
    ...video,
    createdAtUtc: new Date(now).toISOString(),
  };
}

export function listYouTubeVideos(
  limit = 12,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): YouTubeVideoRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, youtube_video_id, title_bn, category, duration_label, screen_label_bn, tasl_credit, published_at_label, sort_order, is_featured, created_at_utc
       FROM videos
       WHERE tenant_id = ?
         AND youtube_video_id NOT IN (${DEMO_YOUTUBE_VIDEO_IDS.map(() => '?').join(', ')})
       ORDER BY is_featured DESC, sort_order ASC, created_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, ...DEMO_YOUTUBE_VIDEO_IDS, limit) as Array<{
    id: string;
    youtube_video_id: string;
    title_bn: string;
    category: string;
    duration_label: string;
    screen_label_bn: MandatoryScreenLabelBn;
    tasl_credit: string;
    published_at_label: string;
    sort_order: number;
    is_featured: number;
    created_at_utc: number;
  }>;

  const seenYtIds = new Set<string>();
  const uniqueRows = rows.filter((r) => {
    const ytId = String(r.youtube_video_id || '').trim();
    if (!ytId || seenYtIds.has(ytId)) return false;
    seenYtIds.add(ytId);
    return true;
  });

  return uniqueRows.slice(0, limit).map((r) => ({
    id: r.id,
    youtubeVideoId: r.youtube_video_id,
    titleBn: r.title_bn,
    category: r.category,
    durationLabel: r.duration_label,
    screenLabelBn: r.screen_label_bn,
    taslCredit: r.tasl_credit,
    publishedAtLabel: r.published_at_label,
    sortOrder: r.sort_order,
    isFeatured: Boolean(r.is_featured),
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
}

export function upsertEpaperEdition(
  edition: Omit<EpaperEditionRecord, 'createdAtUtc'> & { createdAtUtcMs?: number },
  tenantId: string = DEFAULT_DB_TENANT_ID,
) {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = edition.createdAtUtcMs ?? Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO epaper_editions
     (id, tenant_id, edition_date, edition_label_bn, lead_headline_bn, lead_summary_bn, page_count, sections_json, cover_image_url, tasl_credit, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    edition.id,
    safeTenantId,
    edition.editionDate,
    edition.editionLabelBn,
    edition.leadHeadlineBn,
    edition.leadSummaryBn,
    edition.pageCount,
    JSON.stringify(edition.sections),
    edition.coverImageUrl,
    edition.taslCredit,
    now,
  );

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const cloudEpaperId = UUID_RE.test(edition.id)
    ? edition.id
    : (() => {
        const hex = crypto
          .createHash('sha256')
          .update(`banglar-voice-epaper:${safeTenantId}:${edition.editionDate}:${edition.id}`)
          .digest('hex');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
      })();

  void mirrorUpsertToCloud(
    'epaper_editions',
    'id',
    {
      id: cloudEpaperId,
      tenant_id: safeTenantId,
      edition_date: edition.editionDate,
      title: edition.editionLabelBn || edition.leadHeadlineBn || `Banglar Voice ${edition.editionDate}`,
      html: edition.leadSummaryBn || edition.leadHeadlineBn || '',
      article_count: Array.isArray(edition.sections) ? edition.sections.length : 0,
      edition_label_bn: edition.editionLabelBn,
      lead_headline_bn: edition.leadHeadlineBn,
      lead_summary_bn: edition.leadSummaryBn,
      page_count: edition.pageCount,
      sections_json: edition.sections,
      cover_image_url: edition.coverImageUrl,
      tasl_credit: edition.taslCredit,
      created_at_utc: now,
    },
    safeTenantId,
  );
}

export function listEpaperEditions(
  limit = 10,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): EpaperEditionRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, edition_date, edition_label_bn, lead_headline_bn, lead_summary_bn, page_count, sections_json, cover_image_url, tasl_credit, created_at_utc
       FROM epaper_editions
       WHERE tenant_id = ?
       ORDER BY edition_date DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    edition_date: string;
    edition_label_bn: string;
    lead_headline_bn: string;
    lead_summary_bn: string;
    page_count: number;
    sections_json: string;
    cover_image_url: string;
    tasl_credit: string;
    created_at_utc: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    editionDate: r.edition_date,
    editionLabelBn: r.edition_label_bn,
    leadHeadlineBn: r.lead_headline_bn,
    leadSummaryBn: r.lead_summary_bn,
    pageCount: r.page_count,
    sections: JSON.parse(r.sections_json),
    coverImageUrl: r.cover_image_url,
    taslCredit: r.tasl_credit,
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
}

export function upsertDailyEpaperFromArticle(
  article: PublicArticleRecord,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): EpaperEditionRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const bdtDate = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const id =
    safeTenantId === DEFAULT_DB_TENANT_ID
      ? `epaper_${bdtDate.replace(/-/g, '_')}`
      : `epaper_${safeTenantId}_${bdtDate.replace(/-/g, '_')}`;
  const existing = listEpaperEditions(10, safeTenantId).find(
    (e) => e.id === id || e.editionDate === bdtDate,
  );

  let formattedDateBn = bdtDate;
  try {
    formattedDateBn = new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
  } catch {
    // Fallback to ISO date string
  }

  const prevSections = existing?.sections ?? [];
  const deduped = prevSections.filter((s) => s.headlineBn !== article.headline);
  const nextSections = [
    {
      pageNumber: 1,
      sectionBn: article.isBreaking ? 'প্রথম পাতা · ব্রেকিং' : article.category || 'প্রথম পাতা',
      headlineBn: article.headline,
      summaryBn: article.deck.slice(0, 180),
    },
    ...deduped.slice(0, 7).map((s, idx) => ({
      ...s,
      pageNumber: idx + 2,
    })),
  ];

  const edition: EpaperEditionRecord = {
    id,
    editionDate: bdtDate,
    editionLabelBn: `${formattedDateBn} · ঢাকা ডিজিটাল সংস্করণ`,
    leadHeadlineBn: article.headline,
    leadSummaryBn: article.deck.slice(0, 220),
    pageCount: Math.max(8, nextSections.length),
    sections: nextSections,
    coverImageUrl: article.imageUrl,
    taslCredit: article.photoCredit,
    createdAtUtc: new Date().toISOString(),
  };

  upsertEpaperEdition(edition, safeTenantId);
  return edition;
}

/**
 * Compiles a complete daily digital broadsheet e-Paper edition for a BDT date
 * using the top verified articles published that day (or the latest verified
 * articles if fewer exist). Never uses placeholder sample_dhaka.jpg covers.
 */
export function compileDailyEpaperEdition(
  targetBdtDate?: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): EpaperEditionRecord | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const bdtDate =
    targetBdtDate && /^\d{4}-\d{2}-\d{2}$/.test(targetBdtDate)
      ? targetBdtDate
      : new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const recentArticles = listPublicArticles(40, safeTenantId, 0, true);
  if (recentArticles.length === 0) return null;

  const timestamps = listPublicArticleTimestamps(60, safeTenantId);
  const sameDay = recentArticles.filter((a) => {
    const iso = timestamps[a.slug];
    if (!iso) return false;
    const ms = Date.parse(iso);
    if (Number.isNaN(ms)) return false;
    const artBdtDate = new Date(ms + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return artBdtDate === bdtDate;
  });

  const selected = (sameDay.length >= 4 ? sameDay : recentArticles).slice(0, 8);
  const lead = selected[0];
  if (!lead) return null;

  const validCoverArticle = selected.find(
    (a) =>
      a.imageUrl &&
      !/sample_dhaka\.jpg|picsum\.photos|\/assets\/|tier7/i.test(a.imageUrl),
  );

  let formattedDateBn = bdtDate;
  try {
    formattedDateBn = new Intl.DateTimeFormat('bn-BD', {
      timeZone: 'Asia/Dhaka',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date(`${bdtDate}T00:05:00+06:00`));
  } catch {
    // Retain ISO date string
  }

  const id =
    safeTenantId === DEFAULT_DB_TENANT_ID
      ? `epaper_${bdtDate.replace(/-/g, '_')}`
      : `epaper_${safeTenantId}_${bdtDate.replace(/-/g, '_')}`;

  const sections = selected.map((art, idx) => ({
    pageNumber: idx + 1,
    sectionBn: idx === 0 ? 'প্রথম পাতা' : art.category || 'বিশেষ প্রতিবেদন',
    headlineBn: art.headline,
    summaryBn: art.deck.slice(0, 180),
  }));

  const edition: EpaperEditionRecord = {
    id,
    editionDate: bdtDate,
    editionLabelBn: `${formattedDateBn} · ঢাকা ডিজিটাল সংস্করণ`,
    leadHeadlineBn: lead.headline,
    leadSummaryBn: lead.deck.slice(0, 220),
    pageCount: Math.max(8, sections.length),
    sections,
    coverImageUrl: validCoverArticle?.imageUrl ?? '',
    taslCredit: validCoverArticle?.photoCredit ?? 'বাংলার ভয়েস প্রিন্ট ডেস্ক',
    createdAtUtc: new Date().toISOString(),
  };

  upsertEpaperEdition(edition, safeTenantId);
  return edition;
}

export function upsertNewsletterSubscriber(
  email: string,
  preferredEdition = 'daily_morning_bn',
  tenantId: string = DEFAULT_DB_TENANT_ID,
): NewsletterSubscriberRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const normalized = email.trim().toLowerCase();
  const digest = crypto
    .createHash('sha256')
    .update(`${safeTenantId}:${normalized}`)
    .digest('hex')
    .slice(0, 20);
  const id = `sub_${digest}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO newsletter_subscribers (id, tenant_id, email, status, preferred_edition, subscribed_at_utc)
     VALUES (?, ?, ?, 'active', ?, ?)
     ON CONFLICT(tenant_id, email) DO UPDATE SET
       status = 'active',
       preferred_edition = excluded.preferred_edition,
       subscribed_at_utc = excluded.subscribed_at_utc`,
  ).run(id, safeTenantId, normalized, preferredEdition, now);

  void mirrorUpsertToCloud(
    'newsletter_subscribers',
    'tenant_id,email',
    {
      id,
      tenant_id: safeTenantId,
      email: normalized,
      status: 'active',
      preferred_edition: preferredEdition,
      subscribed_at_utc: now,
    },
    safeTenantId,
  );

  return {
    id,
    email: normalized,
    status: 'active',
    preferredEdition,
    subscribedAtUtc: new Date(now).toISOString(),
  };
}

export function listNewsletterSubscribers(
  limit = 50,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): NewsletterSubscriberRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, email, status, preferred_edition, subscribed_at_utc
       FROM newsletter_subscribers
       WHERE tenant_id = ?
       ORDER BY subscribed_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    email: string;
    status: 'active' | 'unsubscribed';
    preferred_edition: string;
    subscribed_at_utc: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    status: r.status,
    preferredEdition: r.preferred_edition,
    subscribedAtUtc: new Date(r.subscribed_at_utc).toISOString(),
  }));
}

export function saveAiProviderKey(
  params: {
    providerId: string;
    displayName: string;
    plaintextKey: string;
    updatedByRole: AdminRoleName;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): AiProviderKeyMetadata {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const encrypted = encryptVaultSecret(params.plaintextKey);
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO ai_provider_keys
     (tenant_id, provider_id, display_name, encrypted_key_b64, iv_b64, auth_tag_b64, key_hint, is_active, updated_by_role, updated_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    safeTenantId,
    params.providerId,
    params.displayName,
    encrypted.encryptedKeyB64,
    encrypted.ivB64,
    encrypted.authTagB64,
    encrypted.keyHint,
    params.updatedByRole,
    now,
  );

  void mirrorUpsertToCloud(
    'ai_provider_keys',
    'tenant_id,provider_id',
    {
      tenant_id: safeTenantId,
      provider_id: params.providerId,
      display_name: params.displayName,
      encrypted_key_b64: encrypted.encryptedKeyB64,
      iv_b64: encrypted.ivB64,
      auth_tag_b64: encrypted.authTagB64,
      key_hint: encrypted.keyHint,
      is_active: true,
      updated_by_role: params.updatedByRole,
      updated_at_utc: now,
    },
    safeTenantId,
  );

  return {
    providerId: params.providerId,
    displayName: params.displayName,
    keyHint: encrypted.keyHint,
    isActive: true,
    updatedByRole: params.updatedByRole,
    updatedAtUtc: new Date(now).toISOString(),
  };
}

export function listAiProviderKeyMetadata(
  tenantId: string = DEFAULT_DB_TENANT_ID,
): AiProviderKeyMetadata[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT provider_id, display_name, key_hint, is_active, updated_by_role, updated_at_utc
       FROM ai_provider_keys
       WHERE tenant_id = ?
       ORDER BY updated_at_utc DESC`,
    )
    .all(safeTenantId) as Array<{
    provider_id: string;
    display_name: string;
    key_hint: string;
    is_active: number;
    updated_by_role: string;
    updated_at_utc: number;
  }>;
  return rows.map((r) => ({
    providerId: r.provider_id,
    displayName: r.display_name,
    keyHint: r.key_hint,
    isActive: Boolean(r.is_active),
    updatedByRole: r.updated_by_role,
    updatedAtUtc: new Date(r.updated_at_utc).toISOString(),
  }));
}

export function getDecryptedAiProviderKey(
  providerId: string,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): string | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const row = db
    .prepare(
      `SELECT encrypted_key_b64, iv_b64, auth_tag_b64
       FROM ai_provider_keys WHERE tenant_id = ? AND provider_id = ? AND is_active = 1`,
    )
    .get(safeTenantId, providerId) as
    | { encrypted_key_b64: string; iv_b64: string; auth_tag_b64: string }
    | undefined;
  if (!row) return null;
  try {
    return decryptVaultSecret({
      encryptedKeyB64: row.encrypted_key_b64,
      ivB64: row.iv_b64,
      authTagB64: row.auth_tag_b64,
    });
  } catch (err) {
    console.warn(
      `[vault] Failed to decrypt vaulted key for "${providerId}" (check VAULT_ENCRYPTION_KEY):`,
      err instanceof Error ? err.message : 'decrypt error',
    );
    return null;
  }
}

export function recordSocialPublishLog(
  entry: {
    id: string;
    packageId: string;
    channel: SocialPublishLogRecord['channel'];
    status: SocialPublishLogRecord['status'];
    externalRef: string;
    detail: string;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): SocialPublishLogRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  db.prepare(
    `INSERT OR REPLACE INTO social_publish_logs
     (id, tenant_id, package_id, channel, status, external_ref, detail, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    entry.id,
    safeTenantId,
    entry.packageId,
    entry.channel,
    entry.status,
    entry.externalRef,
    entry.detail,
    now,
  );

  void mirrorUpsertToCloud(
    'social_publish_logs',
    'id',
    {
      id: entry.id,
      tenant_id: safeTenantId,
      package_id: entry.packageId,
      channel: entry.channel,
      status: entry.status,
      external_ref: entry.externalRef,
      detail: entry.detail,
      created_at_utc: now,
    },
    safeTenantId,
  );

  return {
    ...entry,
    createdAtUtc: new Date(now).toISOString(),
  };
}

export function listSocialPublishLogs(
  limit = 30,
  tenantId: string = DEFAULT_DB_TENANT_ID,
): SocialPublishLogRecord[] {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = db
    .prepare(
      `SELECT id, package_id, channel, status, external_ref, detail, created_at_utc
       FROM social_publish_logs
       WHERE tenant_id = ?
       ORDER BY created_at_utc DESC
       LIMIT ?`,
    )
    .all(safeTenantId, limit) as Array<{
    id: string;
    package_id: string;
    channel: SocialPublishLogRecord['channel'];
    status: SocialPublishLogRecord['status'];
    external_ref: string;
    detail: string;
    created_at_utc: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    packageId: r.package_id,
    channel: r.channel,
    status: r.status,
    externalRef: r.external_ref,
    detail: r.detail,
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
}

export function getClaimedStaffPasscode(tenantId: string = DEFAULT_DB_TENANT_ID): {
  passcodeHash: string;
  passcodeSalt: string;
  claimedByRole: string;
} | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const row = db
    .prepare(
      `SELECT passcode_hash, passcode_salt, claimed_by_role FROM staff_auth_config WHERE tenant_id = ?`,
    )
    .get(safeTenantId) as
    | { passcode_hash: string; passcode_salt: string; claimed_by_role: string }
    | undefined;
  if (!row) return null;
  return {
    passcodeHash: row.passcode_hash,
    passcodeSalt: row.passcode_salt,
    claimedByRole: row.claimed_by_role,
  };
}

export function saveClaimedStaffPasscode(
  params: {
    passcodeHash: string;
    passcodeSalt: string;
    claimedByRole: AdminRoleName;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): boolean {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const existing = getClaimedStaffPasscode(safeTenantId);
  if (existing) return false;
  const now = Date.now();
  db.prepare(
    `INSERT INTO staff_auth_config (tenant_id, passcode_hash, passcode_salt, claimed_by_role, claimed_at_utc)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(safeTenantId, params.passcodeHash, params.passcodeSalt, params.claimedByRole, now);

  void mirrorUpsertToCloud(
    'staff_auth_config',
    'tenant_id',
    {
      tenant_id: safeTenantId,
      passcode_hash: params.passcodeHash,
      passcode_salt: params.passcodeSalt,
      claimed_by_role: params.claimedByRole,
      claimed_at_utc: now,
    },
    safeTenantId,
  );
  return true;
}

// Zero mock/demo data: no starter articles, demo videos, fake e-Paper editions,
// or synthetic social logs are ever seeded into SQLite or Supabase.
void nowUtc;

export async function bootstrapDatabaseBridge(
  tenantId: string = DEFAULT_DB_TENANT_ID,
): Promise<DbBackendMode> {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const mode = await initializeCloudDatabase();
  if (mode === 'sqlite_local') {
    if (
      process.env.AUTOPILOT_AUTO_START?.trim().toLowerCase() === 'true' &&
      !getKillSwitchMap(safeTenantId).autopilot_master_pause
    ) {
      setAutopilotEnabled(true, safeTenantId);
    }
    return mode;
  }

  await mirrorUpsertToCloud(
    'tenants',
    'id',
    {
      id: safeTenantId,
      slug: safeTenantId,
      brand_name_bn: safeTenantId === DEFAULT_DB_TENANT_ID ? 'বাংলার ভয়েস' : safeTenantId,
      primary_domain: safeTenantId === DEFAULT_DB_TENANT_ID ? 'banglar-voice-studio.vercel.app' : null,
      plan_tier: safeTenantId === DEFAULT_DB_TENANT_ID ? 'flagship' : 'newsroom_pro',
      monthly_article_quota: safeTenantId === DEFAULT_DB_TENANT_ID ? 5000 : 500,
      monthly_video_quota: safeTenantId === DEFAULT_DB_TENANT_ID ? 1000 : 120,
      is_active: true,
      created_at_utc: Date.now(),
    },
    safeTenantId,
  );

  // Push baseline RBAC, Kill-Switches, Articles, Videos, E-Paper, and Field Seed to Cloud DB if cloud is empty;
  // otherwise hydrate durable cloud records back into ephemeral container SQLite on restart.
  const existingCloudArticles = await fetchTableRowsFromCloud<Record<string, unknown>>(
    'articles',
    100,
    safeTenantId,
  );
  if (existingCloudArticles && existingCloudArticles.length === 0) {
    for (const role of listRbacRoles(safeTenantId)) {
      await mirrorUpsertToCloud(
        'admin_rbac_roles',
        'tenant_id,role_name',
        {
          tenant_id: safeTenantId,
          role_name: role.roleName,
          label_bn: role.labelBn,
          can_submit_field: role.canSubmitField,
          can_verify_forensics: role.canVerifyForensics,
          can_produce_studio: role.canProduceStudio,
          can_air_tv: role.canAirTv,
          can_toggle_kill_switch: role.canToggleKillSwitch,
          description: role.description,
        },
        safeTenantId,
      );
    }
    for (const sw of listKillSwitches(safeTenantId)) {
      await mirrorUpsertToCloud(
        'admin_kill_switches',
        'tenant_id,switch_key',
        {
          tenant_id: safeTenantId,
          switch_key: sw.switchKey,
          label: sw.label,
          description: sw.description,
          enabled: sw.enabled,
          updated_by_role: sw.updatedByRole,
          updated_at_utc: Date.parse(sw.updatedAtUtc) || Date.now(),
        },
        safeTenantId,
      );
    }
    for (const a of listPublicArticles(20, safeTenantId)) {
      await mirrorUpsertToCloud(
        'articles',
        'id',
        {
          id: a.id,
          tenant_id: safeTenantId,
          slug: a.slug,
          category: a.category,
          headline_bn: a.headline,
          deck_bn: a.deck,
          body_paragraphs_json: a.bodyParagraphs,
          image_url: a.imageUrl,
          image_alt: a.imageAlt,
          caption_bn: a.captionBn,
          photo_credit: a.photoCredit,
          aspect_ratio: a.aspectRatio,
          image_width: a.imageWidth,
          image_height: a.imageHeight,
          published_label: a.publishedLabel,
          read_minutes: a.readMinutes,
          audio_duration_sec: a.audioDurationSec,
          audio_duration_label: a.audioDurationLabel,
          anchor_script_bn: a.anchorScriptBn,
          source_name: a.sourceName,
          source_url: a.sourceUrl,
          is_breaking: Boolean(a.isBreaking),
          audio_url: a.audioUrl ?? null,
          screen_label_bn: a.screenLabelBn ?? null,
          created_at_utc: Date.now(),
        },
        safeTenantId,
      );
    }
    for (const v of listYouTubeVideos(10, safeTenantId)) {
      await mirrorUpsertToCloud(
        'videos',
        'id',
        {
          id: v.id,
          tenant_id: safeTenantId,
          youtube_video_id: v.youtubeVideoId,
          title_bn: v.titleBn,
          category: v.category,
          duration_label: v.durationLabel,
          screen_label_bn: v.screenLabelBn,
          tasl_credit: v.taslCredit,
          published_at_label: v.publishedAtLabel,
          sort_order: v.sortOrder,
          is_featured: v.isFeatured,
          created_at_utc: Date.parse(v.createdAtUtc) || Date.now(),
        },
        safeTenantId,
      );
    }
    for (const e of listEpaperEditions(10, safeTenantId)) {
      await mirrorUpsertToCloud(
        'epaper_editions',
        'id',
        {
          id: e.id,
          tenant_id: safeTenantId,
          edition_date: e.editionDate,
          edition_label_bn: e.editionLabelBn,
          lead_headline_bn: e.leadHeadlineBn,
          lead_summary_bn: e.leadSummaryBn,
          page_count: e.pageCount,
          sections_json: e.sections,
          cover_image_url: e.coverImageUrl,
          tasl_credit: e.taslCredit,
          created_at_utc: Date.parse(e.createdAtUtc) || Date.now(),
        },
        safeTenantId,
      );
    }
    for (const s of listFieldSubmissions(20, safeTenantId)) {
      await mirrorUpsertToCloud(
        'field_submissions',
        'id',
        {
          id: s.id,
          tenant_id: safeTenantId,
          reporter_name: s.reporterName,
          location_bn: s.locationBn,
          headline_bn: s.headlineBn,
          summary_bn: s.summaryBn,
          source_citation: s.sourceCitation,
          visual_type: s.visualType,
          mandatory_screen_label_bn: s.mandatoryScreenLabelBn,
          license_verified: s.licenseVerified,
          license_proof_url: s.licenseProofUrl,
          tasl_credit: s.taslCredit,
          exif_verified: s.exifVerified,
          exif_summary: s.exifSummary,
          c2pa_status: s.c2paStatus,
          phash_hex: s.phashHex,
          image_preview_url: s.imagePreviewUrl,
          policy_passed: s.policyPassed,
          policy_violations_json: s.policyViolations,
          review_status: s.reviewStatus,
          reviewed_by_role: s.reviewedByRole ?? null,
          reviewed_at_utc: s.reviewedAtUtc ? Date.parse(s.reviewedAtUtc) || null : null,
          review_note: s.reviewNote ?? null,
          created_at_utc: Date.parse(s.createdAtUtc) || Date.now(),
        },
        safeTenantId,
      );
    }
  } else if (existingCloudArticles && existingCloudArticles.length > 0) {
    hydrateCloudArticleRows(existingCloudArticles, safeTenantId);

    const cloudVideos = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'videos',
      40,
      safeTenantId,
    );
    if (cloudVideos && cloudVideos.length > 0) {
      const hydrateVideoStmt = db.prepare(
        `INSERT OR REPLACE INTO videos (
          id, tenant_id, youtube_video_id, title_bn, category, duration_label,
          screen_label_bn, tasl_credit, published_at_label, sort_order, is_featured, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const v of cloudVideos) {
        const ytId = String(v.youtube_video_id ?? '').trim();
        if (DEMO_YOUTUBE_VIDEO_ID_SET.has(ytId)) {
          await mirrorDeleteFromCloud('videos', 'youtube_video_id', ytId, safeTenantId);
          continue;
        }
        if (!isValidYoutubeVideoId(ytId)) continue;
        hydrateVideoStmt.run(
          String(v.id ?? ''),
          safeTenantId,
          ytId,
          String(v.title_bn ?? ''),
          String(v.category ?? 'বাংলাদেশ'),
          String(v.duration_label ?? '০১:০০'),
          String(v.screen_label_bn ?? 'প্রতীকী ছবি'),
          String(v.tasl_credit ?? ''),
          String(v.published_at_label ?? ''),
          Number(v.sort_order) || 0,
          v.is_featured === false ? 0 : 1,
          Number(v.created_at_utc) || Date.now(),
        );
      }
    }

    const cloudEpapers = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'epaper_editions',
      20,
      safeTenantId,
    );
    if (cloudEpapers && cloudEpapers.length > 0) {
      const hydrateEpaperStmt = db.prepare(
        `INSERT OR REPLACE INTO epaper_editions (
          id, tenant_id, edition_date, edition_label_bn, lead_headline_bn, lead_summary_bn,
          page_count, sections_json, cover_image_url, tasl_credit, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of cloudEpapers) {
        const secRaw = e.sections_json;
        const secJson = typeof secRaw === 'string' ? secRaw : JSON.stringify(secRaw ?? []);
        hydrateEpaperStmt.run(
          String(e.id ?? ''),
          safeTenantId,
          String(e.edition_date ?? ''),
          String(e.edition_label_bn ?? ''),
          String(e.lead_headline_bn ?? ''),
          String(e.lead_summary_bn ?? ''),
          Number(e.page_count) || 8,
          secJson,
          String(e.cover_image_url ?? ''),
          String(e.tasl_credit ?? ''),
          Number(e.created_at_utc) || Date.now(),
        );
      }
    }

    const cloudAiKeys = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'ai_provider_keys',
      30,
      safeTenantId,
    );
    if (cloudAiKeys && cloudAiKeys.length > 0) {
      const hydrateKeyStmt = db.prepare(
        `INSERT OR REPLACE INTO ai_provider_keys (
          tenant_id, provider_id, display_name, encrypted_key_b64, iv_b64, auth_tag_b64,
          key_hint, is_active, updated_by_role, updated_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const k of cloudAiKeys) {
        hydrateKeyStmt.run(
          safeTenantId,
          String(k.provider_id ?? ''),
          String(k.display_name ?? ''),
          String(k.encrypted_key_b64 ?? ''),
          String(k.iv_b64 ?? ''),
          String(k.auth_tag_b64 ?? ''),
          String(k.key_hint ?? '••••••'),
          k.is_active === false ? 0 : 1,
          String(k.updated_by_role ?? 'Editor-in-Chief'),
          Number(k.updated_at_utc) || Date.now(),
        );
      }
    }

    const cloudSubmissions = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'field_submissions',
      100,
      safeTenantId,
    );
    if (cloudSubmissions && cloudSubmissions.length > 0) {
      const hydrateSubStmt = db.prepare(
        `INSERT OR REPLACE INTO field_submissions (
          id, tenant_id, reporter_name, location_bn, headline_bn, summary_bn, source_citation,
          visual_type, mandatory_screen_label_bn, license_verified, license_proof_url, tasl_credit,
          exif_verified, exif_summary, c2pa_status, phash_hex, image_preview_url, policy_passed,
          policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note,
          created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of cloudSubmissions) {
        const sid = String(s.id ?? '').trim();
        if (!sid) continue;
        const rs = String(s.review_status ?? 'pending_human_approval');
        const safeReviewStatus =
          rs === 'approved' || rs === 'rejected' ? rs : 'pending_human_approval';
        hydrateSubStmt.run(
          sid, safeTenantId, String(s.reporter_name ?? ''), String(s.location_bn ?? ''),
          String(s.headline_bn ?? ''), String(s.summary_bn ?? ''), String(s.source_citation ?? ''),
          String(s.visual_type ?? 'archive'),
          s.mandatory_screen_label_bn ? String(s.mandatory_screen_label_bn) : null,
          s.license_verified === false ? 0 : 1, String(s.license_proof_url ?? ''),
          String(s.tasl_credit ?? ''), s.exif_verified === false ? 0 : 1,
          String(s.exif_summary ?? ''), s.c2pa_status === 'valid' ? 'valid' : 'absent',
          String(s.phash_hex ?? ''), String(s.image_preview_url ?? ''),
          s.policy_passed === false ? 0 : 1,
          JSON.stringify(Array.isArray(s.policy_violations_json) ? s.policy_violations_json : []),
          safeReviewStatus,
          s.reviewed_by_role ? String(s.reviewed_by_role) : null,
          s.reviewed_at_utc ? Number(s.reviewed_at_utc) || null : null,
          s.review_note ? String(s.review_note) : null,
          Number(s.created_at_utc) || Date.now(),
        );
      }
    }

    const cloudSocialLogs = await fetchTableRowsFromCloud<Record<string, unknown>>(
      'social_publish_logs',
      100,
      safeTenantId,
    );
    if (cloudSocialLogs && cloudSocialLogs.length > 0) {
      const hydrateSocStmt = db.prepare(
        `INSERT OR REPLACE INTO social_publish_logs (
          id, tenant_id, package_id, channel, status, external_ref, detail, created_at_utc
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const s of cloudSocialLogs) {
        hydrateSocStmt.run(
          String(s.id ?? ''),
          safeTenantId,
          String(s.package_id ?? ''),
          String(s.channel ?? 'portal'),
          String(s.status ?? 'queued'),
          String(s.external_ref ?? ''),
          String(s.detail ?? ''),
          Number(s.created_at_utc) || Date.now(),
        );
      }
    }
  }

  // Hydrate cloud-updated kill switches back on restart
  const cloudSwitches = await fetchTableRowsFromCloud<{
    switch_key: KillSwitchKey;
    enabled: boolean;
    updated_by_role: AdminRoleName;
    updated_at_utc: number;
  }>('admin_kill_switches', 20, safeTenantId);
  if (cloudSwitches && cloudSwitches.length > 0) {
    for (const sw of cloudSwitches) {
      db.prepare(
        `UPDATE admin_kill_switches SET enabled = ?, updated_by_role = ?, updated_at_utc = ? WHERE tenant_id = ? AND switch_key = ?`,
      ).run(
        sw.enabled ? 1 : 0,
        sw.updated_by_role,
        Number(sw.updated_at_utc) || Date.now(),
        safeTenantId,
        sw.switch_key,
      );
    }
  }

  // Hydrate persisted 24/7 Autopilot scheduler_config across redeploys (or seed it if empty)
  const cloudSchedulerCfg = await fetchTableRowsFromCloud<{
    tenant_id?: string;
    autopilot_enabled: boolean;
    last_article_run_utc: number;
    last_video_slot_bdt: string;
  }>('scheduler_config', 1, safeTenantId);
  if (cloudSchedulerCfg && cloudSchedulerCfg.length > 0) {
    const remote = cloudSchedulerCfg[0];
    db.prepare(
      `UPDATE scheduler_config
       SET autopilot_enabled = ?, last_article_run_utc = ?, last_video_slot_bdt = ?
       WHERE tenant_id = ?`,
    ).run(
      remote.autopilot_enabled ? 1 : 0,
      Number(remote.last_article_run_utc) || 0,
      String(remote.last_video_slot_bdt || ''),
      safeTenantId,
    );
  } else if (cloudSchedulerCfg && cloudSchedulerCfg.length === 0) {
    const localSched = getSchedulerStatus(safeTenantId);
    await mirrorUpsertToCloud(
      'scheduler_config',
      'tenant_id',
      {
        tenant_id: safeTenantId,
        autopilot_enabled: localSched.autopilotEnabled,
        last_article_run_utc: localSched.lastArticleRunUtc,
        last_video_slot_bdt: localSched.lastVideoSlotBdt,
      },
      safeTenantId,
    );
  }

  const cloudSchedulerLogs = await fetchTableRowsFromCloud<{
    slot_bdt: string;
    cadence_type: string;
    status: string;
    detail: string;
    created_at_utc: number;
  }>('scheduler_logs', 20, safeTenantId);
  if (cloudSchedulerLogs?.length) {
    const hydrateSchedulerLog = db.prepare(
      `INSERT INTO scheduler_logs (tenant_id, slot_bdt, cadence_type, status, detail, created_at_utc)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM scheduler_logs
         WHERE tenant_id = ? AND cadence_type = ? AND created_at_utc = ?
       )`,
    );
    for (const log of [...cloudSchedulerLogs].reverse()) {
      hydrateSchedulerLog.run(
        safeTenantId,
        String(log.slot_bdt ?? ''),
        String(log.cadence_type ?? ''),
        String(log.status ?? ''),
        String(log.detail ?? ''),
        Number(log.created_at_utc) || 0,
        safeTenantId,
        String(log.cadence_type ?? ''),
        Number(log.created_at_utc) || 0,
      );
    }
  }

  if (
    process.env.AUTOPILOT_AUTO_START?.trim().toLowerCase() === 'true' &&
    !getKillSwitchMap(safeTenantId).autopilot_master_pause
  ) {
    setAutopilotEnabled(true, safeTenantId);
  }

  return mode;
}

function hydrateCloudArticleRows(
  rows: Array<Record<string, unknown>>,
  safeTenantId: string,
): number {
  const hydrateArticleStmt = db.prepare(
    `INSERT OR REPLACE INTO articles (
      id, tenant_id, slug, category, headline_bn, deck_bn, body_paragraphs_json,
      title_en, deck_en, content_en,
      image_url, image_alt, caption_bn, photo_credit, aspect_ratio,
      image_width, image_height, published_label, read_minutes,
      audio_duration_sec, audio_duration_label, anchor_script_bn,
      source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  let count = 0;
  for (const row of rows) {
    const id = String(row.id ?? '').trim();
    if (!id) continue;
    let bodyParas = parseParagraphsField(
      row.body_paragraphs_json ?? row.body_paragraphs ?? row.bodyParagraphs,
    );
    if (bodyParas.length === 0) {
      const textFallback = String(
        row.content_bn ||
          row.body ||
          row.content ||
          row.content_text ||
          row.anchor_script_bn ||
          '',
      ).trim();
      if (textFallback) {
        bodyParas = textFallback
          .split(/\n+/)
          .map((p) => p.trim())
          .filter(Boolean);
      }
    }
    const rawDeck = String(
      row.deck_bn ||
        row.deck ||
        row.excerpt_bn ||
        row.summary_bn ||
        row.summary ||
        row.excerpt ||
        '',
    ).trim();
    const firstPara = bodyParas[0]?.trim() ?? '';
    const resolvedDeck =
      rawDeck ||
      (firstPara.length > 220
        ? `${firstPara.slice(0, 220).trimEnd()}…`
        : firstPara);
    if (bodyParas.length === 0 && resolvedDeck) {
      bodyParas = [resolvedDeck];
    }
    const bodyJson = JSON.stringify(bodyParas);
    const parsedTimestamp = (() => {
      const numeric = Number(row.created_at_utc);
      if (Number.isFinite(numeric) && numeric > 0) return numeric;
      const iso = String(row.published_at || row.created_at || '');
      const ms = iso ? Date.parse(iso) : NaN;
      return Number.isFinite(ms) && ms > 0 ? ms : Date.now();
    })();
    const headlineText = String(
      row.headline_bn || row.headline || row.title_bn || row.title || row.slug || 'বাংলার ভয়েস সংবাদ',
    );
    const rawImageCandidate = String(
      row.image_url ||
        row.cover_image_url ||
        row.cover_image ||
        row.featured_image ||
        row.thumbnail_url ||
        '',
    ).trim();
    const safeImageUrl = cleanPublicImageUrl(rawImageCandidate);
    const sourceName = String(row.source_name ?? 'বাংলার ভয়েস ডেস্ক');
    const normalizedCategory = inferEditorialCategory(
      String(row.category ?? row.category_key ?? 'বাংলাদেশ'),
      sourceName,
      headlineText,
    );
    const hydratedPublishedLabel =
      String(row.published_label ?? '').trim() || formatPublishedLabelBn(parsedTimestamp);
    const hydratedTitleEn = String(row.title_en ?? '').trim() || null;
    const hydratedDeckEn = String(row.deck_en ?? row.excerpt_en ?? '').trim() || null;
    const hydratedContentEn = String(row.content_en ?? '').trim() || null;
    hydrateArticleStmt.run(
      id,
      safeTenantId,
      String(row.slug ?? id),
      normalizedCategory,
      headlineText,
      resolvedDeck,
      bodyJson,
      hydratedTitleEn,
      hydratedDeckEn,
      hydratedContentEn,
      safeImageUrl,
      String(row.image_alt ?? row.image_alt_bn ?? headlineText),
      String(row.caption_bn ?? ''),
      String(row.photo_credit ?? row.image_credit ?? ''),
      row.aspect_ratio === '3:2' ? '3:2' : '16:9',
      Number(row.image_width) || 1280,
      Number(row.image_height) || 720,
      hydratedPublishedLabel,
      String(row.read_minutes ?? '২ মিনিট পড়া'),
      Number(row.audio_duration_sec) || 60,
      String(row.audio_duration_label ?? '০১:০০'),
      String(row.anchor_script_bn ?? ''),
      sourceName,
      String(row.source_url ?? 'https://banglar-voice-studio.vercel.app'),
      row.is_breaking ? 1 : 0,
      row.audio_url ? String(row.audio_url) : null,
      row.screen_label_bn ? String(row.screen_label_bn) : null,
      parsedTimestamp,
    );
    count += 1;
  }
  return count;
}

export async function syncArticlesFromCloud(
  tenantId: string = DEFAULT_DB_TENANT_ID,
  limit = 40,
): Promise<number> {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const rows = await fetchTableRowsFromCloud<Record<string, unknown>>(
    'articles',
    Math.min(100, Math.max(1, limit)),
    safeTenantId,
  );
  if (!rows || rows.length === 0) return 0;
  return hydrateCloudArticleRows(rows, safeTenantId);
}

