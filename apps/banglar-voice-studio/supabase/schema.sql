-- ============================================================================
-- TENANT_ID + TIMESTAMP COLUMNS PRELUDE  (safe on fresh DB, safe on existing DB)
-- Fresh DB: to_regclass() returns NULL for each table -> ALTERs are skipped.
-- Existing DB: missing columns are added BEFORE any CREATE INDEX
-- that references them, so schema.sql no longer fails.
-- ============================================================================
DO $$
DECLARE
  tbl text;
  tables text[] := ARRAY[
    'articles','videos','epaper_editions','newsletter_subscribers',
    'field_submissions','admin_rbac_roles','admin_kill_switches',
    'compliance_audit_logs','ai_provider_keys','social_publish_logs',
    'episodic_memory','semantic_entities','visual_phash_memory',
    'broadcast_packages','scheduler_config','scheduler_logs','staff_auth_config'
  ];
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''banglarvoice-main''', tbl);
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS created_at_utc BIGINT NOT NULL DEFAULT 0', tbl);
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS published_at_utc BIGINT NOT NULL DEFAULT 0', tbl);
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS used_at_utc BIGINT NOT NULL DEFAULT 0', tbl);
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS subscribed_at_utc BIGINT NOT NULL DEFAULT 0', tbl);
    END IF;
  END LOOP;

  IF to_regclass('public.videos') IS NOT NULL THEN
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
  END IF;

  IF to_regclass('public.epaper_editions') IS NOT NULL THEN
    ALTER TABLE public.epaper_editions ADD COLUMN IF NOT EXISTS edition_date TEXT NOT NULL DEFAULT '';
  END IF;

  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';
  END IF;
END $$;
-- ============================================================================

-- ============================================================================
-- Banglar Voice (বাংলার ভয়েস · banglarvoice24news.com)
-- Production Multi-Tenant PostgreSQL / Supabase Schema with Row-Level Security
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 0. Multi-Tenant SaaS Control Plane Tables
CREATE TABLE IF NOT EXISTS public.tenants (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  brand_name_bn TEXT NOT NULL,
  primary_domain TEXT UNIQUE,
  plan_tier TEXT NOT NULL DEFAULT 'flagship' CHECK (plan_tier IN ('starter', 'newsroom_pro', 'enterprise', 'flagship')),
  monthly_article_quota INTEGER NOT NULL DEFAULT 500,
  monthly_video_quota INTEGER NOT NULL DEFAULT 120,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at_utc BIGINT NOT NULL
);

INSERT INTO public.tenants (id, slug, brand_name_bn, primary_domain, plan_tier, monthly_article_quota, monthly_video_quota, is_active, created_at_utc)
VALUES (
  'banglarvoice-main',
  'banglarvoice-main',
  'বাংলার ভয়েস',
  'banglarvoice24news.com',
  'flagship',
  5000,
  1000,
  TRUE,
  (EXTRACT(EPOCH FROM NOW())::BIGINT * 1000)
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.tenant_memberships (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  role_name TEXT NOT NULL CHECK (role_name IN ('Field Reporter', 'Visual Verification Editor', 'Broadcast Producer', 'TV Playout Operator', 'Editor-in-Chief', 'Fact-Checker', 'Compliance Auditor')),
  invited_by UUID,
  created_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.tenant_usage_metering (
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  billing_month TEXT NOT NULL, -- YYYY-MM
  articles_published INTEGER NOT NULL DEFAULT 0,
  videos_rendered INTEGER NOT NULL DEFAULT 0,
  youtube_uploads INTEGER NOT NULL DEFAULT 0,
  ai_tokens_used BIGINT NOT NULL DEFAULT 0,
  updated_at_utc BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, billing_month)
);

-- Helper for RLS policies: returns active session tenant or NULL when unset
CREATE OR REPLACE FUNCTION public.current_bvai_tenant_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', TRUE), '');
$$;

-- 1. Published Editorial Articles (Public Reader + Studio Origin)
CREATE TABLE IF NOT EXISTS public.articles (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  slug TEXT NOT NULL,
  category TEXT NOT NULL,
  headline_bn TEXT NOT NULL,
  deck_bn TEXT NOT NULL,
  body_paragraphs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  image_url TEXT NOT NULL,
  image_alt TEXT NOT NULL,
  caption_bn TEXT NOT NULL,
  photo_credit TEXT NOT NULL,
  aspect_ratio TEXT NOT NULL CHECK (aspect_ratio IN ('16:9', '3:2')),
  image_width INTEGER NOT NULL DEFAULT 1280,
  image_height INTEGER NOT NULL DEFAULT 720,
  published_label TEXT NOT NULL,
  read_minutes TEXT NOT NULL,
  audio_duration_sec INTEGER NOT NULL DEFAULT 60,
  audio_duration_label TEXT NOT NULL,
  anchor_script_bn TEXT NOT NULL,
  source_name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  is_breaking BOOLEAN NOT NULL DEFAULT FALSE,
  audio_url TEXT,
  screen_label_bn TEXT,
  created_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_articles_tenant_created
  ON public.articles (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_articles_tenant_category_created
  ON public.articles (tenant_id, category, created_at_utc DESC);

-- 2. YouTube-Only Broadcast Video Hub (Strict 11-char YouTube ID)
CREATE TABLE IF NOT EXISTS public.videos (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  youtube_video_id TEXT NOT NULL CHECK (youtube_video_id ~ '^[A-Za-z0-9_-]{11}$'),
  title_bn TEXT NOT NULL,
  category TEXT NOT NULL,
  duration_label TEXT NOT NULL,
  screen_label_bn TEXT NOT NULL CHECK (screen_label_bn IN ('আর্কাইভ ফুটেজ', 'প্রতীকী ছবি', 'পুনর্নির্মিত দৃশ্য')),
  tasl_credit TEXT NOT NULL,
  published_at_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_featured BOOLEAN NOT NULL DEFAULT TRUE,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_videos_tenant_featured_order
  ON public.videos (tenant_id, is_featured, sort_order ASC, created_at_utc DESC);

-- 3. Daily E-Paper Editions
CREATE TABLE IF NOT EXISTS public.epaper_editions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  edition_date TEXT NOT NULL,
  edition_label_bn TEXT NOT NULL,
  lead_headline_bn TEXT NOT NULL,
  lead_summary_bn TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 8,
  sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  cover_image_url TEXT NOT NULL,
  tasl_credit TEXT NOT NULL,
  created_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, edition_date)
);

CREATE INDEX IF NOT EXISTS idx_epaper_tenant_date
  ON public.epaper_editions (tenant_id, edition_date DESC);

-- 4. Public Newsletter Subscribers
CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'unsubscribed')),
  preferred_edition TEXT NOT NULL DEFAULT 'daily_morning_bn',
  subscribed_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, email)
);

CREATE INDEX IF NOT EXISTS idx_newsletter_tenant_sub
  ON public.newsletter_subscribers (tenant_id, subscribed_at_utc DESC);

-- 5. Field Reporter Submissions (EXIF / C2PA / Policy-Gated)
CREATE TABLE IF NOT EXISTS public.field_submissions (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  reporter_name TEXT NOT NULL,
  location_bn TEXT NOT NULL,
  headline_bn TEXT NOT NULL,
  summary_bn TEXT NOT NULL,
  source_citation TEXT NOT NULL,
  visual_type TEXT NOT NULL,
  mandatory_screen_label_bn TEXT,
  license_verified BOOLEAN NOT NULL DEFAULT FALSE,
  license_proof_url TEXT NOT NULL,
  tasl_credit TEXT NOT NULL,
  exif_verified BOOLEAN NOT NULL DEFAULT FALSE,
  exif_summary TEXT NOT NULL,
  c2pa_status TEXT NOT NULL CHECK (c2pa_status IN ('valid', 'absent')),
  phash_hex TEXT NOT NULL,
  image_preview_url TEXT NOT NULL,
  policy_passed BOOLEAN NOT NULL DEFAULT FALSE,
  policy_violations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_field_submissions_tenant_created
  ON public.field_submissions (tenant_id, created_at_utc DESC);

-- 6. 5-Role Staff RBAC Matrix
CREATE TABLE IF NOT EXISTS public.admin_rbac_roles (
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  role_name TEXT NOT NULL,
  label_bn TEXT NOT NULL,
  can_submit_field BOOLEAN NOT NULL DEFAULT FALSE,
  can_verify_forensics BOOLEAN NOT NULL DEFAULT FALSE,
  can_produce_studio BOOLEAN NOT NULL DEFAULT FALSE,
  can_air_tv BOOLEAN NOT NULL DEFAULT FALSE,
  can_toggle_kill_switch BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT NOT NULL,
  PRIMARY KEY (tenant_id, role_name)
);

-- 7. Emergency Kill-Switches
CREATE TABLE IF NOT EXISTS public.admin_kill_switches (
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  switch_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by_role TEXT NOT NULL,
  updated_at_utc BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, switch_key)
);

-- 8. Append-Only Compliance Audit Ledger
CREATE TABLE IF NOT EXISTS public.compliance_audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  actor_role TEXT NOT NULL,
  surface TEXT NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_compliance_audit_tenant_created
  ON public.compliance_audit_logs (tenant_id, created_at_utc DESC);

-- 9. Encrypted Server-Side AI Provider Keys Vault (AES-256-GCM ciphertext only)
CREATE TABLE IF NOT EXISTS public.ai_provider_keys (
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  provider_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  encrypted_key_b64 TEXT NOT NULL,
  iv_b64 TEXT NOT NULL,
  auth_tag_b64 TEXT NOT NULL,
  key_hint TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_role TEXT NOT NULL,
  updated_at_utc BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, provider_id)
);

-- 10. Social & Edge Playout Publish Logs
CREATE TABLE IF NOT EXISTS public.social_publish_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  package_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('youtube', 'facebook', 'x_wire', 'portal', 'tv_playout')),
  status TEXT NOT NULL CHECK (status IN ('published', 'queued', 'blocked')),
  external_ref TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_social_logs_tenant_created
  ON public.social_publish_logs (tenant_id, created_at_utc DESC);

-- 11. Autonomous Pipeline Episodic, Semantic, pHash, Package & Scheduler State
CREATE TABLE IF NOT EXISTS public.episodic_memory (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  dedup_hash TEXT NOT NULL,
  topic_normalized TEXT NOT NULL,
  headline_bn TEXT NOT NULL,
  summary_bn TEXT NOT NULL,
  cadence_type TEXT NOT NULL,
  published_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, dedup_hash)
);

CREATE INDEX IF NOT EXISTS idx_episodic_tenant_published
  ON public.episodic_memory (tenant_id, published_at_utc DESC);

CREATE TABLE IF NOT EXISTS public.semantic_entities (
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  entity_key TEXT NOT NULL,
  canonical_bn TEXT NOT NULL,
  phonetic_bn TEXT NOT NULL,
  category TEXT NOT NULL,
  updated_at_utc BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, entity_key)
);

CREATE TABLE IF NOT EXISTS public.visual_phash_memory (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  phash_hex TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_platform TEXT NOT NULL,
  tasl_credit TEXT NOT NULL,
  used_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_phash_tenant_used
  ON public.visual_phash_memory (tenant_id, used_at_utc DESC);

CREATE TABLE IF NOT EXISTS public.broadcast_packages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  topic_query TEXT NOT NULL,
  contract_json JSONB NOT NULL,
  card_image_path TEXT NOT NULL,
  audio_path TEXT,
  video_path TEXT,
  tts_engine_used TEXT NOT NULL,
  audio_duration_sec REAL NOT NULL,
  phash_hex TEXT NOT NULL,
  verification_notes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_packages_tenant_created
  ON public.broadcast_packages (tenant_id, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS public.scheduler_config (
  tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
  autopilot_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  last_article_run_utc BIGINT NOT NULL DEFAULT 0,
  last_video_slot_bdt TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS public.scheduler_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
  slot_bdt TEXT NOT NULL,
  cadence_type TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT NOT NULL,
  created_at_utc BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduler_logs_tenant_created
  ON public.scheduler_logs (tenant_id, created_at_utc DESC);

CREATE TABLE IF NOT EXISTS public.staff_auth_config (
  tenant_id TEXT PRIMARY KEY DEFAULT 'banglarvoice-main',
  passcode_hash TEXT NOT NULL,
  passcode_salt TEXT NOT NULL,
  claimed_by_role TEXT NOT NULL,
  claimed_at_utc BIGINT NOT NULL
);

-- ============================================================================
-- Row Level Security (Strict Cross-Tenant Isolation Across ALL 20 Tables)
-- ============================================================================
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_usage_metering ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.epaper_editions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_rbac_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_kill_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.compliance_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_provider_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_publish_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.episodic_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.semantic_entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.visual_phash_memory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.broadcast_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduler_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduler_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_auth_config ENABLE ROW LEVEL SECURITY;

-- Public-read tables (Reader Portal SELECT scoped to active tenant or flagship default)
DROP POLICY IF EXISTS public_read_articles ON public.articles;
DROP POLICY IF EXISTS tenant_articles_public_select ON public.articles;
CREATE POLICY tenant_articles_public_select ON public.articles
  FOR SELECT
  USING (tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main'));

DROP POLICY IF EXISTS tenant_articles_write_isolation ON public.articles;
CREATE POLICY tenant_articles_write_isolation ON public.articles
  FOR ALL
  USING (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  )
  WITH CHECK (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  );

DROP POLICY IF EXISTS public_read_videos ON public.videos;
DROP POLICY IF EXISTS tenant_videos_public_select ON public.videos;
CREATE POLICY tenant_videos_public_select ON public.videos
  FOR SELECT
  USING (
    is_featured = TRUE
    AND tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main')
  );

DROP POLICY IF EXISTS tenant_videos_write_isolation ON public.videos;
CREATE POLICY tenant_videos_write_isolation ON public.videos
  FOR ALL
  USING (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  )
  WITH CHECK (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  );

DROP POLICY IF EXISTS public_read_epaper ON public.epaper_editions;
DROP POLICY IF EXISTS tenant_epaper_public_select ON public.epaper_editions;
CREATE POLICY tenant_epaper_public_select ON public.epaper_editions
  FOR SELECT
  USING (tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main'));

DROP POLICY IF EXISTS tenant_epaper_write_isolation ON public.epaper_editions;
CREATE POLICY tenant_epaper_write_isolation ON public.epaper_editions
  FOR ALL
  USING (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  )
  WITH CHECK (
    public.current_bvai_tenant_id() IS NOT NULL
    AND tenant_id = public.current_bvai_tenant_id()
  );

-- Tenants table isolation
DROP POLICY IF EXISTS tenant_self_isolation ON public.tenants;
CREATE POLICY tenant_self_isolation ON public.tenants
  FOR ALL
  USING (
    public.current_bvai_tenant_id() IS NOT NULL
    AND id = public.current_bvai_tenant_id()
  )
  WITH CHECK (
    public.current_bvai_tenant_id() IS NOT NULL
    AND id = public.current_bvai_tenant_id()
  );

-- Strict tenant_id isolation across all internal, editorial, vault, and SaaS tables
DO $$
DECLARE
  tbl TEXT;
  restricted_tables TEXT[] := ARRAY[
    'tenant_memberships',
    'tenant_usage_metering',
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
    'staff_auth_config'
  ];
BEGIN
  FOREACH tbl IN ARRAY restricted_tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_%s_isolation ON public.%I', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY tenant_%s_isolation ON public.%I
       FOR ALL
       USING (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id())
       WITH CHECK (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id())',
      tbl,
      tbl
    );
  END LOOP;

  -- On Supabase projects, explicitly revoke direct anon REST/SQL grants on sensitive tables
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.ai_provider_keys, public.staff_auth_config, public.newsletter_subscribers, public.compliance_audit_logs, public.field_submissions, public.admin_rbac_roles, public.admin_kill_switches, public.social_publish_logs, public.episodic_memory, public.semantic_entities, public.visual_phash_memory, public.broadcast_packages, public.scheduler_config, public.scheduler_logs, public.tenant_memberships, public.tenant_usage_metering FROM anon';
  END IF;
END $$;
