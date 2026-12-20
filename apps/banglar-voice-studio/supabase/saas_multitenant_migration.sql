-- ============================================================================
-- Banglar Voice (বাংলার ভয়েস) — Multi-Tenant SaaS RLS Migration (Idempotent)
-- Safely upgrades existing single-tenant Supabase/PostgreSQL deployments to full
-- multi-tenant tenant_id isolation + Row-Level Security across ALL 20 tables.
-- ============================================================================

-- 1. SaaS Tenants & Subscription Plans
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

-- 2. Verified Per-User Tenant Memberships
CREATE TABLE IF NOT EXISTS public.tenant_memberships (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  role_name TEXT NOT NULL CHECK (role_name IN ('Field Reporter', 'Visual Verification Editor', 'Broadcast Producer', 'TV Playout Operator', 'Editor-in-Chief', 'Fact-Checker', 'Compliance Auditor')),
  invited_by UUID,
  created_at_utc BIGINT NOT NULL,
  UNIQUE (tenant_id, user_id)
);

-- 3. Monthly Usage Metering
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

-- 4. Helper for RLS Session Tenant Context
CREATE OR REPLACE FUNCTION public.current_bvai_tenant_id()
RETURNS TEXT
LANGUAGE SQL
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_tenant_id', TRUE), '');
$$;

-- 5. Add tenant_id Column Across ALL 17 Newsroom Operational Tables
ALTER TABLE public.articles ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.epaper_editions ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.newsletter_subscribers ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.field_submissions ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.admin_rbac_roles ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.admin_kill_switches ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.compliance_audit_logs ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.ai_provider_keys ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.social_publish_logs ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.episodic_memory ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.semantic_entities ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.visual_phash_memory ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.broadcast_packages ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.scheduler_config ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.scheduler_logs ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';
ALTER TABLE public.staff_auth_config ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main';

-- 6. Upgrade Legacy Single-Tenant Unique/Primary Constraints to Tenant-Scoped Constraints
DO $$
BEGIN
  -- articles(slug) -> articles(tenant_id, slug)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.articles'::regclass AND conname = 'articles_slug_key'
  ) THEN
    ALTER TABLE public.articles DROP CONSTRAINT articles_slug_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.articles'::regclass AND conname = 'articles_tenant_slug_key'
  ) THEN
    ALTER TABLE public.articles ADD CONSTRAINT articles_tenant_slug_key UNIQUE (tenant_id, slug);
  END IF;

  -- epaper_editions(edition_date) -> epaper_editions(tenant_id, edition_date)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.epaper_editions'::regclass AND conname = 'epaper_editions_edition_date_key'
  ) THEN
    ALTER TABLE public.epaper_editions DROP CONSTRAINT epaper_editions_edition_date_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.epaper_editions'::regclass AND conname = 'epaper_editions_tenant_date_key'
  ) THEN
    ALTER TABLE public.epaper_editions ADD CONSTRAINT epaper_editions_tenant_date_key UNIQUE (tenant_id, edition_date);
  END IF;

  -- newsletter_subscribers(email) -> newsletter_subscribers(tenant_id, email)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.newsletter_subscribers'::regclass AND conname = 'newsletter_subscribers_email_key'
  ) THEN
    ALTER TABLE public.newsletter_subscribers DROP CONSTRAINT newsletter_subscribers_email_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.newsletter_subscribers'::regclass AND conname = 'newsletter_subscribers_tenant_email_key'
  ) THEN
    ALTER TABLE public.newsletter_subscribers ADD CONSTRAINT newsletter_subscribers_tenant_email_key UNIQUE (tenant_id, email);
  END IF;

  -- episodic_memory(dedup_hash) -> episodic_memory(tenant_id, dedup_hash)
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.episodic_memory'::regclass AND conname = 'episodic_memory_dedup_hash_key'
  ) THEN
    ALTER TABLE public.episodic_memory DROP CONSTRAINT episodic_memory_dedup_hash_key;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'public.episodic_memory'::regclass AND conname = 'episodic_memory_tenant_dedup_key'
  ) THEN
    ALTER TABLE public.episodic_memory ADD CONSTRAINT episodic_memory_tenant_dedup_key UNIQUE (tenant_id, dedup_hash);
  END IF;

  -- Composite PK upgrades for admin_rbac_roles, admin_kill_switches, ai_provider_keys, semantic_entities
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.admin_rbac_roles'::regclass AND c.contype = 'p'
    GROUP BY c.conname HAVING COUNT(*) = 1
  ) THEN
    ALTER TABLE public.admin_rbac_roles DROP CONSTRAINT admin_rbac_roles_pkey;
    ALTER TABLE public.admin_rbac_roles ADD PRIMARY KEY (tenant_id, role_name);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.admin_kill_switches'::regclass AND c.contype = 'p'
    GROUP BY c.conname HAVING COUNT(*) = 1
  ) THEN
    ALTER TABLE public.admin_kill_switches DROP CONSTRAINT admin_kill_switches_pkey;
    ALTER TABLE public.admin_kill_switches ADD PRIMARY KEY (tenant_id, switch_key);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.ai_provider_keys'::regclass AND c.contype = 'p'
    GROUP BY c.conname HAVING COUNT(*) = 1
  ) THEN
    ALTER TABLE public.ai_provider_keys DROP CONSTRAINT ai_provider_keys_pkey;
    ALTER TABLE public.ai_provider_keys ADD PRIMARY KEY (tenant_id, provider_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.semantic_entities'::regclass AND c.contype = 'p'
    GROUP BY c.conname HAVING COUNT(*) = 1
  ) THEN
    ALTER TABLE public.semantic_entities DROP CONSTRAINT semantic_entities_pkey;
    ALTER TABLE public.semantic_entities ADD PRIMARY KEY (tenant_id, entity_key);
  END IF;

  -- Upgrade scheduler_config & staff_auth_config if legacy `id INTEGER CHECK (id = 1)` exists
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'scheduler_config' AND column_name = 'id'
  ) THEN
    ALTER TABLE public.scheduler_config DROP CONSTRAINT IF EXISTS scheduler_config_id_check;
    ALTER TABLE public.scheduler_config DROP CONSTRAINT IF EXISTS scheduler_config_pkey;
    ALTER TABLE public.scheduler_config DROP COLUMN id;
    ALTER TABLE public.scheduler_config ADD PRIMARY KEY (tenant_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'staff_auth_config' AND column_name = 'id'
  ) THEN
    ALTER TABLE public.staff_auth_config DROP CONSTRAINT IF EXISTS staff_auth_config_id_check;
    ALTER TABLE public.staff_auth_config DROP CONSTRAINT IF EXISTS staff_auth_config_pkey;
    ALTER TABLE public.staff_auth_config DROP COLUMN id;
    ALTER TABLE public.staff_auth_config ADD PRIMARY KEY (tenant_id);
  END IF;
END $$;

-- 7. Composite Tenant Indexes
CREATE INDEX IF NOT EXISTS idx_articles_tenant_created ON public.articles (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_articles_tenant_category_created ON public.articles (tenant_id, category, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_videos_tenant_featured_order ON public.videos (tenant_id, is_featured, sort_order ASC, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_epaper_tenant_date ON public.epaper_editions (tenant_id, edition_date DESC);
CREATE INDEX IF NOT EXISTS idx_newsletter_tenant_sub ON public.newsletter_subscribers (tenant_id, subscribed_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_field_submissions_tenant_created ON public.field_submissions (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_compliance_audit_tenant_created ON public.compliance_audit_logs (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_social_logs_tenant_created ON public.social_publish_logs (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_episodic_tenant_published ON public.episodic_memory (tenant_id, published_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_phash_tenant_used ON public.visual_phash_memory (tenant_id, used_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_packages_tenant_created ON public.broadcast_packages (tenant_id, created_at_utc DESC);
CREATE INDEX IF NOT EXISTS idx_scheduler_logs_tenant_created ON public.scheduler_logs (tenant_id, created_at_utc DESC);

-- 8. Enable Postgres Row-Level Security (RLS) on ALL 20 Tables & Install Isolation Policies
DO $$
DECLARE
  tbl TEXT;
  all_tables TEXT[] := ARRAY[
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
    'staff_auth_config'
  ];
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
  FOREACH tbl IN ARRAY all_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
  END LOOP;

  -- Public-read tables (Reader Portal SELECT + Tenant-Scoped Writes)
  DROP POLICY IF EXISTS tenant_articles_isolation ON public.articles;
  DROP POLICY IF EXISTS public_read_articles ON public.articles;
  DROP POLICY IF EXISTS tenant_articles_public_select ON public.articles;
  CREATE POLICY tenant_articles_public_select ON public.articles
    FOR SELECT
    USING (tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main'));
  DROP POLICY IF EXISTS tenant_articles_write_isolation ON public.articles;
  CREATE POLICY tenant_articles_write_isolation ON public.articles
    FOR ALL
    USING (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id())
    WITH CHECK (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id());

  DROP POLICY IF EXISTS public_read_videos ON public.videos;
  DROP POLICY IF EXISTS tenant_videos_public_select ON public.videos;
  CREATE POLICY tenant_videos_public_select ON public.videos
    FOR SELECT
    USING (is_featured = TRUE AND tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main'));
  DROP POLICY IF EXISTS tenant_videos_write_isolation ON public.videos;
  CREATE POLICY tenant_videos_write_isolation ON public.videos
    FOR ALL
    USING (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id())
    WITH CHECK (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id());

  DROP POLICY IF EXISTS public_read_epaper ON public.epaper_editions;
  DROP POLICY IF EXISTS tenant_epaper_public_select ON public.epaper_editions;
  CREATE POLICY tenant_epaper_public_select ON public.epaper_editions
    FOR SELECT
    USING (tenant_id = COALESCE(public.current_bvai_tenant_id(), 'banglarvoice-main'));
  DROP POLICY IF EXISTS tenant_epaper_write_isolation ON public.epaper_editions;
  CREATE POLICY tenant_epaper_write_isolation ON public.epaper_editions
    FOR ALL
    USING (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id())
    WITH CHECK (public.current_bvai_tenant_id() IS NOT NULL AND tenant_id = public.current_bvai_tenant_id());

  DROP POLICY IF EXISTS tenant_self_isolation ON public.tenants;
  CREATE POLICY tenant_self_isolation ON public.tenants
    FOR ALL
    USING (public.current_bvai_tenant_id() IS NOT NULL AND id = public.current_bvai_tenant_id())
    WITH CHECK (public.current_bvai_tenant_id() IS NOT NULL AND id = public.current_bvai_tenant_id());

  DROP POLICY IF EXISTS tenant_packages_isolation ON public.broadcast_packages;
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

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON public.ai_provider_keys, public.staff_auth_config, public.newsletter_subscribers, public.compliance_audit_logs, public.field_submissions, public.admin_rbac_roles, public.admin_kill_switches, public.social_publish_logs, public.episodic_memory, public.semantic_entities, public.visual_phash_memory, public.broadcast_packages, public.scheduler_config, public.scheduler_logs, public.tenant_memberships, public.tenant_usage_metering FROM anon';
  END IF;
END $$;
