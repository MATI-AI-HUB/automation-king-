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
  AiProviderKeyMetadata,
  BroadcastPackageRecord,
  CadenceType,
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
  VisualType,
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
      ]) {
        if (!tableHasColumn('field_submissions', col)) {
          db.exec(`ALTER TABLE field_submissions ADD COLUMN ${col} ${def};`);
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
  '20:30',
  '21:30',
  '22:30',
];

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
    reviewStatus?: 'pending_human_approval' | 'approved' | 'rejected';
    reviewedByRole?: string | null;
    reviewedAtUtc?: number | null;
    reviewNote?: string | null;
  },
  tenantId: string = DEFAULT_DB_TENANT_ID,
): FieldSubmissionRecord {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const now = Date.now();
  const reviewStatus = entry.reviewStatus ?? 'pending_human_approval';
  const reviewedByRole = entry.reviewedByRole ?? null;
  const reviewedAtUtc = entry.reviewedAtUtc ?? null;
  const reviewNote = entry.reviewNote ?? null;
  db.prepare(
    `INSERT OR REPLACE INTO field_submissions
     (id, tenant_id, reporter_name, location_bn, headline_bn, summary_bn, source_citation, visual_type, mandatory_screen_label_bn,
      license_verified, license_proof_url, tasl_credit, exif_verified, exif_summary, c2pa_status, phash_hex, image_preview_url,
      policy_passed, policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    syncStatus: 'synced',
    createdAtUtc: new Date(now).toISOString(),
  };
}

export function setFieldSubmissionReviewStatus(
  id: string,
  reviewStatus: 'pending_human_approval' | 'approved' | 'rejected',
  reviewedByRole: string,
  reviewNote: string = '',
  tenantId: string = DEFAULT_DB_TENANT_ID,
): FieldSubmissionRecord | null {
  const safeTenantId = ensureTenantBootstrapped(tenantId);
  const cleanId = id.trim();
  if (!cleanId) return null;
  const now = Date.now();
  const res = db
    .prepare(
      `UPDATE field_submissions
       SET review_status = ?, reviewed_by_role = ?, reviewed_at_utc = ?, review_note = ?
       WHERE id = ? AND tenant_id = ?`,
    )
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
              policy_passed, policy_violations_json, review_status, reviewed_by_role, reviewed_at_utc, review_note, created_at_utc
       FROM field_submissions
       WHERE tenant_id = ?
       ORDER BY created_at_utc DESC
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
    review_status: 'pending_human_approval' | 'approved' | 'rejected' | null;
    reviewed_by_role: string | null;
    reviewed_at_utc: number | null;
    review_note: string | null;
    created_at_utc: number;
  }>;

  return rows.map((r) => ({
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
    syncStatus: 'synced',
    createdAtUtc: new Date(r.created_at_utc).toISOString(),
  }));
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
  db.prepare(
    `INSERT OR REPLACE INTO articles
     (id, tenant_id, slug, category, headline_bn, deck_bn, body_paragraphs_json, image_url, image_alt, caption_bn, photo_credit,
      aspect_ratio, image_width, image_height, published_label, read_minutes, audio_duration_sec, audio_duration_label,
      anchor_script_bn, source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    article.id,
    safeTenantId,
    article.slug,
    article.category,
    article.headline,
    article.deck,
    bodyJson,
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
      `SELECT id, slug, category, headline_bn, deck_bn, body_paragraphs_json, image_url, image_alt, caption_bn, photo_credit,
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
      .replace(/\s{2,}/g, ' ')
      .trim();

  return rows
    .filter((r) => /[\u0980-\u09FF]/.test(String(r.headline_bn || '')))
    .map((r) => {
      const createdMs = Number(r.created_at_utc);
      const publishedAt =
        Number.isFinite(createdMs) && createdMs > 0 ? new Date(createdMs).toISOString() : undefined;
      const cleanHeadline = stripCreditLeak(r.headline_bn);
      return {
        id: r.id,
        slug: r.slug,
        category: inferEditorialCategory(r.category, r.source_name, cleanHeadline),
        headline: cleanHeadline,
        deck: stripCreditLeak(r.deck_bn),
        bodyParagraphs: parseParagraphsField(
          (r as any).body_paragraphs_json ?? (r as any).body_paragraphs ?? (r as any).bodyParagraphs,
        )
          .map(stripCreditLeak)
          .filter(Boolean),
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
        audioDurationSec: r.audio_duration_sec,
        audioDurationLabel: r.audio_duration_label,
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
      `SELECT id, slug, category, headline_bn, deck_bn, body_paragraphs_json, image_url, image_alt, caption_bn, photo_credit,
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
  const createdMs = Number(r.created_at_utc);
  const publishedAt =
    Number.isFinite(createdMs) && createdMs > 0 ? new Date(createdMs).toISOString() : undefined;
  return {
    id: r.id,
    slug: r.slug,
    category: inferEditorialCategory(r.category, r.source_name, r.headline_bn),
    headline: r.headline_bn,
    deck: r.deck_bn,
    bodyParagraphs: parseParagraphsField((r as any).body_paragraphs_json ?? (r as any).body_paragraphs ?? (r as any).bodyParagraphs),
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
    audioDurationSec: r.audio_duration_sec,
    audioDurationLabel: r.audio_duration_label,
    anchorScriptBn: r.anchor_script_bn,
    sourceName: r.source_name,
    sourceUrl: r.source_url,
    isBreaking: Boolean(r.is_breaking),
    audioUrl: r.audio_url,
    screenLabelBn: r.screen_label_bn,
  };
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

  void mirrorUpsertToCloud(
    'videos',
    'id',
    {
      id: video.id,
      tenant_id: safeTenantId,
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

  return rows.map((r) => ({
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

  void mirrorUpsertToCloud(
    'epaper_editions',
    'id',
    {
      id: edition.id,
      tenant_id: safeTenantId,
      edition_date: edition.editionDate,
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

const ALLOW_SEED_DATA = process.env.ALLOW_SEED_DATA === 'true';

// Seed initial demo articles only when explicitly enabled for local dev/testing.
const articleCnt = (
  db
    .prepare(`SELECT COUNT(*) AS cnt FROM articles WHERE tenant_id = ?`)
    .get(DEFAULT_DB_TENANT_ID) as { cnt: number }
).cnt;
if (ALLOW_SEED_DATA && articleCnt === 0) {
  const seedArticles: Array<PublicArticleRecord & { createdAtUtcMs: number }> = [
    {
      id: 'dhaka-metro-corridor-2026',
      slug: 'dhaka-metro-corridor-investment',
      category: 'অর্থনীতি',
      headline: 'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
      deck: 'রাজধানীর প্রধান অর্থনৈতিক অঞ্চলের সঙ্গে দ্রুতগতির গণপরিবহন যুক্ত হওয়ায় সরবরাহ ব্যবস্থায় গতি এসেছে বলে জানিয়েছে অর্থনৈতিক সমীক্ষা।',
      bodyParagraphs: [
        'ঢাকার প্রধান বাণিজ্যিক করিডোর ঘিরে নতুন প্রাতিষ্ঠানিক বিনিয়োগ বাড়তে শুরু করেছে। মেট্রোরেল ও এলিভেটেড সংযোগ সড়কের কারণে অফিস ও খুচরা বাণিজ্যিক এলাকায় দৈনিক যাতায়াত সময় গড়ে ৩৮ শতাংশ কমেছে বলে সাম্প্রতিক সমীক্ষায় উঠে এসেছে।',
        'অর্থনীতিবিদদের মতে, পরিবহন খাতে সময় ও জ্বালানি ব্যয় সাশ্রয় হওয়ায় ক্ষুদ্র ও মাঝারি উদ্যোক্তাদের পরিচালন খরচ প্রায় ১৮ শতাংশ পর্যন্ত হ্রাস পেতে পারে।',
        'তবে দীর্ঘমেয়াদী সুফল ধরে রাখতে হলে স্টেশন-সংলগ্ন ফিডার বাস সার্ভিস এবং ডিজিটাল টিকিটিং ব্যবস্থার সমন্বয় জরুরি বলে প্রতিবেদনে উল্লেখ করা হয়েছে।',
      ],
      imageUrl: '/api/media/sample_dhaka.jpg',
      imageAlt: 'সন্ধ্যায় ঢাকার বাণিজ্যিক এলাকা ও মেট্রোরেল ভায়াডাক্টের দৃশ্য',
      captionBn: 'সন্ধ্যার আলোয় ঢাকার মতিঝিল-ফার্মগেট মেট্রোরেল করিডোর ও বাণিজ্যিক অঞ্চলের সংযোগ সড়ক।',
      photoCredit: 'বাংলার ভয়েস আর্কাইভ · ফটোগ্রাফি ডেস্ক',
      aspectRatio: '16:9',
      imageWidth: 1280,
      imageHeight: 720,
      publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ২৫ মিনিট আগে',
      readMinutes: '৪ মিনিট পড়া',
      audioDurationSec: 85,
      audioDurationLabel: '০১:২৫',
      anchorScriptBn:
        'ঢাকার প্রধান বাণিজ্যিক করিডোর ঘিরে নতুন বিনিয়োগ বাড়তে শুরু করেছে। অর্থনৈতিক সমীক্ষায় দেখা গেছে, মেট্রোরেল সংযোগের ফলে যাতায়াত সময় কমেছে এবং পরিবহন ব্যয় আঠারো শতাংশ পর্যন্ত কমতে পারে।',
      sourceName: 'Bangladesh Economic Review',
      sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/economic-review',
      isBreaking: true,
      screenLabelBn: 'প্রতীকী ছবি',
      createdAtUtcMs: nowUtc,
    },
    {
      id: 'geneva-digital-trade-2026',
      slug: 'geneva-digital-customs-accord',
      category: 'বিশ্ব',
      headline: 'জেনেভা সম্মেলনে ডিজিটাল শুল্ক ও সরবরাহ নিরাপত্তা চুক্তিতে ঐকমত্য',
      deck: 'উন্নয়নশীল দেশগুলোর রপ্তানি প্রক্রিয়া সহজ করতে সীমান্ত-পারাপার কাগজপত্র শতভাগ ডিজিটাল করার প্রস্তাব গৃহীত হয়েছে।',
      bodyParagraphs: [
        'জেনেভায় অনুষ্ঠিত আন্তর্জাতিক বাণিজ্য সম্মেলনে ৪২টি দেশের প্রতিনিধিরা ডিজিটাল কাস্টমস ক্লিয়ারেন্স ও স্বয়ংক্রিয় শুল্ক যাচাইকরণ কাঠামোয় একমত হয়েছেন।',
        'নতুন এই কাঠামোর আওতায় বন্দর থেকে পণ্য খালাসের সময়সীমা ৩০ শতাংশ কমে আসবে এবং মধ্যস্বত্বভোগী ব্যয় উল্লেখযোগ্যভাবে কমবে বলে আশা করা হচ্ছে।',
      ],
      imageUrl: '/api/media/sample_summit.jpg',
      imageAlt: 'আন্তর্জাতিক কূনৈতিক সম্মেলন কক্ষের মঞ্চ ও মাইক্রোফোন',
      captionBn: 'জেনেভায় বহুপাক্ষিক বাণিজ্য নিরাপত্তা ও ডিজিটাল শুল্ক অধিবেশনের মূল কক্ষ।',
      photoCredit: 'Geneva Trade Wire · সিসি বাই ৪.০',
      aspectRatio: '3:2',
      imageWidth: 1200,
      imageHeight: 800,
      publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ১ ঘণ্টা আগে',
      readMinutes: '৩ মিনিট পড়া',
      audioDurationSec: 72,
      audioDurationLabel: '০১:১২',
      anchorScriptBn:
        'জেনেভায় আন্তর্জাতিক বাণিজ্য সম্মেলনে ডিজিটাল শুল্ক ও সরবরাহ নিরাপত্তা চুক্তিতে বিয়াল্লিশটি দেশ একমত হয়েছে। এর ফলে বন্দর থেকে পণ্য খালাস প্রক্রিয়া আরও দ্রুত হবে।',
      sourceName: 'Geneva Trade Wire',
      sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/geneva-trade',
      isBreaking: false,
      screenLabelBn: 'আর্কাইভ ফুটেজ',
      createdAtUtcMs: nowUtc - 3600_000,
    },
    {
      id: 'edge-ai-bangla-newsroom-2026',
      slug: 'low-latency-bangla-edge-ai',
      category: 'প্রযুক্তি',
      headline: 'বাংলা ভাষা ও সংবাদ প্রক্রিয়াকরণে লো-ল্যাটেন্সি এজ এআই অবকাঠামো চালু',
      deck: 'স্থানীয় ডেটা সেন্টারে ভয়েস সিন্থেসিস ও রিয়েল-টাইম ফ্যাক্ট-চেকিং মডেল যুক্ত হওয়ায় ব্রডকাস্ট গতি দ্বিগুণ হয়েছে।',
      bodyParagraphs: [
        'বাংলা ভাষার যুক্তবর্ণ, সংখ্যা ও তারিখ স্বাভাবিকীকরণের জন্য বিশেষায়িত এজ কম্পিউটিং ও অডিও সিন্থেসিস পাইপলাইন চালু করা হয়েছে।',
        'স্বয়ংক্রিয় প্রি-পাবলিশ যাচাইকরণ গেটের মাধ্যমে প্রতিটি খবরের সূত্র, ছবি এবং ভয়েস স্ক্রিপ্ট সম্প্রচারের আগেই পরীক্ষা করা সম্ভব হচ্ছে।',
      ],
      imageUrl: '/api/media/sample_ai_lab.jpg',
      imageAlt: 'আধুনিক ক্লাউড ডেটা সেন্টারের সার্ভার র‍্যাক করিডোর',
      captionBn: 'স্বয়ংক্রিয় বাংলা সংবাদ ও অডিও সিন্থেসিসের জন্য ব্যবহৃত লো-ল্যাটেন্সি ডেটা সেন্টার।',
      photoCredit: 'South Asia Tech Desk · প্রতীকী চিত্র',
      aspectRatio: '3:2',
      imageWidth: 1200,
      imageHeight: 800,
      publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ২ ঘণ্টা আগে',
      readMinutes: '৫ মিনিট পড়া',
      audioDurationSec: 94,
      audioDurationLabel: '০১:৩৪',
      anchorScriptBn:
        'বাংলা ভাষায় স্বয়ংক্রিয় সংবাদ প্রক্রিয়াকরণ ও অডিও সিন্থেসিসের জন্য নতুন লো-ল্যাটেন্সি অবকাঠামো চালু হয়েছে। এতে ব্রডকাস্ট উৎপাদন গতি দ্বিগুণ হয়েছে।',
      sourceName: 'South Asia Tech Desk',
      sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/tech-desk',
      isBreaking: false,
      screenLabelBn: 'প্রতীকী ছবি',
      createdAtUtcMs: nowUtc - 7200_000,
    },
    {
      id: 'chittagong-port-record-2026',
      slug: 'chittagong-port-container-record',
      category: 'বাণিজ্য',
      headline: 'চট্টগ্রাম বন্দরে অটোমেটেড কনটেইনার হ্যান্ডলিংয়ে নতুন দৈনিক রেকর্ড',
      deck: 'নতুন গ্যান্ট্রি ক্রেন ও ডিজিটাল ইয়ার্ড ম্যানেজমেন্ট চালুর পর জাহাজের গড় অবস্থানকাল ২৪ ঘণ্টার নিচে নেমেছে।',
      bodyParagraphs: [
        'চট্টগ্রাম সমুদ্রবন্দরের নিউমুরিং টার্মিনালে স্বয়ংক্রিয় ইয়ার্ড ট্র্যাকিং ও অতিরিক্ত গ্যান্ট্রি ক্রেন যুক্ত হওয়ায় দৈনিক কনটেইনার হ্যান্ডলিং সক্ষমতা বেড়েছে।',
        'বন্দর কর্তৃপক্ষ জানিয়েছে, রপ্তানিমুখী তৈরি পোশাক ও শিল্প কাঁচামালের চালান এখন নির্ধারিত সময়ের আগেই জাহাজীকরণ করা সম্ভব হচ্ছে।',
      ],
      imageUrl: '/api/media/sample_port.jpg',
      imageAlt: 'ভোরের কুয়াশায় চট্টগ্রাম বন্দরের কনটেইনার ও গ্যান্ট্রি ক্রেন',
      captionBn: 'ভোরের আলোয় চট্টগ্রাম বন্দরের কনটেইনার টার্মিনালে স্বয়ংক্রিয় গ্যান্ট্রি ক্রেন কার্যক্রম।',
      photoCredit: 'Maritime Logistics Bulletin · আর্কাইভ',
      aspectRatio: '3:2',
      imageWidth: 1200,
      imageHeight: 800,
      publishedLabel: '১৭ ডিসেম্বর ২০২৬ · ৩ ঘণ্টা আগে',
      readMinutes: '৩ মিনিট পড়া',
      audioDurationSec: 68,
      audioDurationLabel: '০১:০৮',
      anchorScriptBn:
        'চট্টগ্রাম বন্দরে স্বয়ংক্রিয় কনটেইনার ব্যবস্থাপনার ফলে জাহাজের গড় অবস্থানকাল চব্বিশ ঘণ্টার নিচে নেমে এসেছে এবং রপ্তানি কার্যক্রম আরও গতিশীল হয়েছে।',
      sourceName: 'Maritime Logistics Bulletin',
      sourceUrl: 'https://banglar-voice-studio.vercel.app/sources/port-bulletin',
      isBreaking: false,
      screenLabelBn: 'আর্কাইভ ফুটেজ',
      createdAtUtcMs: nowUtc - 10800_000,
    },
  ];
  for (const a of seedArticles) {
    upsertPublicArticle(a, DEFAULT_DB_TENANT_ID);
  }
}

// Legacy seed videos are intentionally never inserted. Only OAuth-uploaded
// or explicitly verified YouTube IDs may enter the public video hub.

const epaperCnt = (
  db
    .prepare(`SELECT COUNT(*) AS cnt FROM epaper_editions WHERE tenant_id = ?`)
    .get(DEFAULT_DB_TENANT_ID) as { cnt: number }
).cnt;
if (ALLOW_SEED_DATA && epaperCnt === 0) {
  upsertEpaperEdition(
    {
      id: 'epaper_2026_12_17',
      editionDate: '2026-12-17',
      editionLabelBn: 'বৃহস্পতিবার, ১৭ ডিসেম্বর ২০২৬ · ঢাকা সংস্করণ',
      leadHeadlineBn: 'বাণিজ্য করিডোর ও ডিজিটাল বন্দরে নতুন বিনিয়োগ কাঠামো',
      leadSummaryBn:
        'প্রথম পাতায় ঢাকার মেট্রো করিডোর সমীক্ষা, চট্টগ্রাম বন্দরের রেকর্ড ও জেনেভা ডিজিটাল শুল্ক চুক্তির পূর্ণাঙ্গ বিশ্লেষণ।',
      pageCount: 8,
      sections: [
        {
          pageNumber: 1,
          sectionBn: 'প্রথম পাতা',
          headlineBn: 'ঢাকার মেট্রো করিডোরে নতুন বাণিজ্যিক বিনিয়োগ, পরিবহন ব্যয় কমবে ১৮ শতাংশ',
          summaryBn: 'দ্রুতগতির গণপরিবহন ও ফিডার রুট সমন্বয়ে নগর সরবরাহ ব্যবস্থায় উল্লেখযোগ্য গতি।',
        },
        {
          pageNumber: 2,
          sectionBn: 'জাতীয় ও বন্দর',
          headlineBn: 'চট্টগ্রাম বন্দরে অটোমেটেড কনটেইনার হ্যান্ডলিংয়ে নতুন দৈনিক রেকর্ড',
          summaryBn: 'নিউমুরিং টার্মিনালে জাহাজের গড় অবস্থানকাল ২৪ ঘণ্টার নিচে নেমে এসেছে।',
        },
        {
          pageNumber: 4,
          sectionBn: 'আন্তর্জাতিক',
          headlineBn: 'জেনেভা সম্মেলনে ডিজিটাল শুল্ক ও সরবরাহ নিরাপত্তা চুক্তিতে ঐকমত্য',
          summaryBn: '৪২টি দেশের অংশগ্রহণে কাগজবিহীন কাস্টমস ক্লিয়ারেন্স কাঠামো অনুমোদন।',
        },
        {
          pageNumber: 6,
          sectionBn: 'প্রযুক্তি ও এআই',
          headlineBn: 'বাংলা ভাষা ও সংবাদ প্রক্রিয়াকরণে লো-ল্যাটেন্সি এজ এআই অবকাঠামো চালু',
          summaryBn: 'স্বয়ংক্রিয় প্রি-পাবলিশ ফ্যাক্ট-চেক ও ১৪৯ শব্দ/মিনিট ভয়েস স্বাভাবিকীকরণ।',
        },
      ],
      coverImageUrl: '',
      taslCredit: 'Dhaka Morning Broadsheet | BVAI Print Desk | Wikimedia Commons | CC-BY-4.0',
      createdAtUtcMs: nowUtc,
    },
    DEFAULT_DB_TENANT_ID,
  );

  upsertEpaperEdition(
    {
      id: 'epaper_2026_12_16',
      editionDate: '2026-12-16',
      editionLabelBn: 'বুধবার, ১৬ ডিসেম্বর ২০২৬ · বিজয় দিবস বিশেষ সংস্করণ',
      leadHeadlineBn: 'ডিজিটাল অর্থনীতি ও নবায়নযোগ্য বিদ্যুৎ গ্রিডের দীর্ঘমেয়াদী রোডম্যাপ',
      leadSummaryBn:
        'উত্তরাঞ্চলে ৩০০ মেগাওয়াট সৌরবিদ্যুৎ ও ব্যাটারি স্টোরেজ প্রকল্পের অগ্রগতি প্রতিবেদন।',
      pageCount: 12,
      sections: [
        {
          pageNumber: 1,
          sectionBn: 'প্রথম পাতা',
          headlineBn: 'উত্তরাঞ্চলে গ্রিড-স্কেল ব্যাটারি স্টোরেজসহ ৩০০ মেগাওয়াট সৌরবিদ্যুৎ প্রকল্প',
          summaryBn: 'পিক আওয়ারে লোডশেডিং কমাতে জাতীয় গ্রিডে নবায়নযোগ্য বিদ্যুতের অংশীদারিত্ব বৃদ্ধি।',
        },
        {
          pageNumber: 3,
          sectionBn: 'অর্থনীতি',
          headlineBn: 'তাৎক্ষণিক রেমিট্যান্স নিষ্পত্তিতে নতুন আন্তঃব্যাংক পেমেন্ট করিডোর চালু',
          summaryBn: 'বৈধ ব্যাংকিং চ্যানেলে প্রবাসী আয় পাঠাতে খরচ ১ শতাংশের নিচে নামানোর লক্ষ্য।',
        },
      ],
      coverImageUrl: '/api/media/sample_port.jpg',
      taslCredit: 'Victory Day Edition | BVAI Archive | Wikimedia Commons | CC-BY-4.0',
      createdAtUtcMs: nowUtc - 86_400_000,
    },
    DEFAULT_DB_TENANT_ID,
  );
}

const socialCnt = (
  db
    .prepare(`SELECT COUNT(*) AS cnt FROM social_publish_logs WHERE tenant_id = ?`)
    .get(DEFAULT_DB_TENANT_ID) as { cnt: number }
).cnt;
if (ALLOW_SEED_DATA && socialCnt === 0) {
  recordSocialPublishLog(
    {
      id: 'soc_seed_01',
      packageId: 'dhaka-metro-corridor-2026',
      channel: 'youtube',
      status: 'published',
      externalRef: 'https://banglar-voice-studio.vercel.app/news/dhaka-metro-corridor-2026',
      detail: 'Verified broadcast bulletin published with 4-part TASL credit and mandatory screen label.',
    },
    DEFAULT_DB_TENANT_ID,
  );
}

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
    const hydrateArticleStmt = db.prepare(
      `INSERT OR REPLACE INTO articles (
        id, tenant_id, slug, category, headline_bn, deck_bn, body_paragraphs_json,
        image_url, image_alt, caption_bn, photo_credit, aspect_ratio,
        image_width, image_height, published_label, read_minutes,
        audio_duration_sec, audio_duration_label, anchor_script_bn,
        source_name, source_url, is_breaking, audio_url, screen_label_bn, created_at_utc
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const row of existingCloudArticles) {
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
      hydrateArticleStmt.run(
        String(row.id ?? ''),
        safeTenantId,
        String(row.slug ?? row.id ?? ''),
        normalizedCategory,
        headlineText,
        resolvedDeck,
        bodyJson,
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
    }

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
