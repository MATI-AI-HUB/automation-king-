-- Banglar Voice Production Zero-Mock & Pipeline Hardening Migration
-- Idempotent migration for project fqqdpngmftoddffvdukn.
-- Covers: legacy purge, strict constraints, video_slots atomic lock table,
-- RLS policies, 14-minute pg_cron ingest schedule, and PostgREST schema reload.

-- 1. Purge legacy/demo records and harden public.articles
DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles
      ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS word_count INTEGER,
      ADD COLUMN IF NOT EXISTS published_at_bdt TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'published',
      ADD COLUMN IF NOT EXISTS source_url TEXT;

    -- Backfill word_count from content_bn or body_paragraphs_json when missing
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'content_bn'
    ) THEN
      ALTER TABLE public.articles DROP CONSTRAINT IF EXISTS articles_status_check;
ALTER TABLE public.articles DROP CONSTRAINT IF EXISTS articles_published_word_count_check;
ALTER TABLE public.articles DROP CONSTRAINT IF EXISTS articles_no_demo_check;
UPDATE public.articles
      SET word_count = COALESCE(
        NULLIF(array_length(regexp_split_to_array(btrim(COALESCE(content_bn, '')), '\s+'), 1), 0),
        0
      )
      WHERE word_count IS NULL;
    ELSE
      UPDATE public.articles
      SET word_count = COALESCE(
        (
          SELECT CASE
            WHEN btrim(string_agg(elem, ' ')) = '' THEN 0
            ELSE array_length(regexp_split_to_array(btrim(string_agg(elem, ' ')), '\s+'), 1)
          END
          FROM jsonb_array_elements_text(COALESCE(body_paragraphs_json, '[]'::jsonb)) AS elem
        ),
        0
      )
      WHERE word_count IS NULL;
    END IF;

    UPDATE public.articles
    SET word_count = 0
    WHERE word_count IS NULL;

    -- Backfill published_at_bdt where missing
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'published_at'
    ) THEN
      UPDATE public.articles
      SET published_at_bdt = to_char(
        COALESCE(published_at, now()) AT TIME ZONE 'Asia/Dhaka',
        'YYYY-MM-DD HH24:MI:SS "BDT"'
      )
      WHERE published_at_bdt IS NULL OR btrim(published_at_bdt) = '';
    ELSIF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'created_at_utc'
    ) THEN
      UPDATE public.articles
      SET published_at_bdt = to_char(
        to_timestamp(COALESCE(created_at_utc, (EXTRACT(EPOCH FROM now()) * 1000)::bigint) / 1000.0)
          AT TIME ZONE 'Asia/Dhaka',
        'YYYY-MM-DD HH24:MI:SS "BDT"'
      )
      WHERE published_at_bdt IS NULL OR btrim(published_at_bdt) = '';
    END IF;

    -- Normalize legacy status values before applying CHECK constraint
    UPDATE public.articles
    SET status = CASE
      WHEN status IN ('published', 'pending_review', 'rejected') THEN status
      WHEN status IN ('pending', 'draft', 'flagged', 'needs_review') THEN 'pending_review'
      ELSE 'rejected'
    END;

    -- Permanently purge demo articles and under-length published articles
    DELETE FROM public.articles
    WHERE is_demo = true
       OR (status = 'published' AND word_count < 300);

    -- Deduplicate source_url keeping newest row before UNIQUE constraint
    DELETE FROM public.articles a
    USING (
      SELECT ctid,
             ROW_NUMBER() OVER (
               PARTITION BY source_url
               ORDER BY ctid DESC
             ) AS rn
      FROM public.articles
      WHERE source_url IS NOT NULL AND btrim(source_url) <> ''
    ) dup
    WHERE a.ctid = dup.ctid AND dup.rn > 1;

    ALTER TABLE public.articles
      ALTER COLUMN word_count SET NOT NULL,
      ALTER COLUMN word_count SET DEFAULT 0,
      ALTER COLUMN is_demo SET NOT NULL,
      ALTER COLUMN is_demo SET DEFAULT false,
      ALTER COLUMN status SET NOT NULL,
      ALTER COLUMN status SET DEFAULT 'published';

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'articles_source_url_unique' AND conrelid = 'public.articles'::regclass
    ) THEN
      ALTER TABLE public.articles
        ADD CONSTRAINT articles_source_url_unique UNIQUE (source_url);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'articles_status_check' AND conrelid = 'public.articles'::regclass
    ) THEN
      ALTER TABLE public.articles
        ADD CONSTRAINT articles_status_check
        CHECK (status IN ('published', 'pending_review', 'rejected'));
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'articles_published_word_count_check' AND conrelid = 'public.articles'::regclass
    ) THEN
      ALTER TABLE public.articles
        ADD CONSTRAINT articles_published_word_count_check
        CHECK (status <> 'published' OR word_count >= 300);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'articles_no_demo_check' AND conrelid = 'public.articles'::regclass
    ) THEN
      ALTER TABLE public.articles
        ADD CONSTRAINT articles_no_demo_check CHECK (is_demo = false);
    END IF;
  END IF;
END $$;

-- 2. Create/harden atomic concurrency lock table public.video_slots
CREATE TABLE IF NOT EXISTS public.video_slots (
  slot_date_bdt DATE NOT NULL,
  slot_index SMALLINT NOT NULL CHECK (slot_index BETWEEN 1 AND 10),
  slot_time_bdt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'locked'
    CHECK (status IN ('locked', 'rendering', 'published', 'failed')),
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  youtube_id TEXT CHECK (youtube_id IS NULL OR youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  PRIMARY KEY (slot_date_bdt, slot_index)
);

-- 3. Purge demo/invalid videos and harden public.videos
DO $$
DECLARE
  demo_ids CONSTANT TEXT[] := ARRAY[
    'M7lc1UVf-VE', 'aqz-KE-bpKQ', 'YE7VzlLtp-4', 'LXb3EKWsInQ',
    'dQw4w9WgXcQ', 'jNQXAC9IVRw'
  ];
BEGIN
  IF to_regclass('public.videos') IS NOT NULL THEN
    SET LOCAL session_replication_role = replica;
    ALTER TABLE public.videos
      ADD COLUMN IF NOT EXISTS youtube_id TEXT,
      ADD COLUMN IF NOT EXISTS slot_date_bdt DATE,
      ADD COLUMN IF NOT EXISTS slot_index SMALLINT,
      ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

    -- Backfill youtube_id from legacy youtube_video_id if present
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'videos' AND column_name = 'youtube_video_id'
    ) THEN
      UPDATE public.videos
      SET youtube_id = youtube_video_id
      WHERE (youtube_id IS NULL OR btrim(youtube_id) = '')
        AND youtube_video_id IS NOT NULL;
    END IF;

    -- Delete demo rows, known placeholder IDs, or malformed YouTube IDs
    DELETE FROM public.videos
    WHERE is_demo = true
       OR youtube_id IS NULL
       OR youtube_id = ANY (demo_ids)
       OR youtube_id !~ '^[A-Za-z0-9_-]{11}$';

    ALTER TABLE public.videos
      ALTER COLUMN youtube_id SET NOT NULL,
      ALTER COLUMN is_demo SET NOT NULL,
      ALTER COLUMN is_demo SET DEFAULT false;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'videos_slot_index_check' AND conrelid = 'public.videos'::regclass
    ) THEN
      ALTER TABLE public.videos
        ADD CONSTRAINT videos_slot_index_check
        CHECK (slot_index IS NULL OR slot_index BETWEEN 1 AND 10);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'videos_slot_unique' AND conrelid = 'public.videos'::regclass
    ) THEN
      ALTER TABLE public.videos
        ADD CONSTRAINT videos_slot_unique UNIQUE (slot_date_bdt, slot_index);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'videos_youtube_id_format_check' AND conrelid = 'public.videos'::regclass
    ) THEN
      ALTER TABLE public.videos
        ADD CONSTRAINT videos_youtube_id_format_check
        CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$');
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'videos_no_demo_check' AND conrelid = 'public.videos'::regclass
    ) THEN
      ALTER TABLE public.videos
        ADD CONSTRAINT videos_no_demo_check CHECK (is_demo = false);
    END IF;
  END IF;
END $$;

-- 4. Apply strict Row-Level Security (RLS) on public.articles, public.videos, public.video_slots
DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "public_read_published_articles" ON public.articles;
    CREATE POLICY "public_read_published_articles"
      ON public.articles
      FOR SELECT
      TO anon, authenticated
      USING (status = 'published' AND is_demo = false);

    DROP POLICY IF EXISTS "service_role_manage_articles" ON public.articles;
    CREATE POLICY "service_role_manage_articles"
      ON public.articles
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);

    REVOKE INSERT, UPDATE, DELETE ON public.articles FROM anon, authenticated;
    GRANT SELECT ON public.articles TO anon, authenticated;
  END IF;

  IF to_regclass('public.videos') IS NOT NULL THEN
    ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "public_read_verified_videos" ON public.videos;
    CREATE POLICY "public_read_verified_videos"
      ON public.videos
      FOR SELECT
      TO anon, authenticated
      USING (is_demo = false);

    DROP POLICY IF EXISTS "service_role_manage_videos" ON public.videos;
    CREATE POLICY "service_role_manage_videos"
      ON public.videos
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);

    REVOKE INSERT, UPDATE, DELETE ON public.videos FROM anon, authenticated;
    GRANT SELECT ON public.videos TO anon, authenticated;
  END IF;

  IF to_regclass('public.video_slots') IS NOT NULL THEN
    ALTER TABLE public.video_slots ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "service_role_manage_video_slots" ON public.video_slots;
    CREATE POLICY "service_role_manage_video_slots"
      ON public.video_slots
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);

    REVOKE ALL ON public.video_slots FROM anon, authenticated;
  END IF;
END $$;

-- 5. Mirror video_slots & demo purge if isolated studio schema exists
DO $$
DECLARE
  demo_ids CONSTANT TEXT[] := ARRAY[
    'M7lc1UVf-VE', 'aqz-KE-bpKQ', 'YE7VzlLtp-4', 'LXb3EKWsInQ',
    'dQw4w9WgXcQ', 'jNQXAC9IVRw'
  ];
BEGIN
  IF to_regclass('studio.videos') IS NOT NULL THEN
    DELETE FROM studio.videos
    WHERE youtube_video_id = ANY (demo_ids)
       OR youtube_video_id !~ '^[A-Za-z0-9_-]{11}$';
  END IF;

  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'studio') THEN
    CREATE TABLE IF NOT EXISTS studio.video_slots (
      slot_date_bdt DATE NOT NULL,
      slot_index SMALLINT NOT NULL CHECK (slot_index BETWEEN 1 AND 10),
      slot_time_bdt TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'locked'
        CHECK (status IN ('locked', 'rendering', 'published', 'failed')),
      locked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      youtube_id TEXT CHECK (youtube_id IS NULL OR youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
      PRIMARY KEY (slot_date_bdt, slot_index)
    );
  END IF;
END $$;

-- 6. Register 14-minute pg_cron job invoking Edge Function `ingest` via Vault secrets
--    Reads `SUPABASE_URL` / `service_role_key` from vault.decrypted_secrets (never hardcoded).
DO $$
DECLARE
  existing_job_id BIGINT;
  has_cron BOOLEAN;
  has_net BOOLEAN;
BEGIN
  SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') INTO has_cron;
  SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_net') INTO has_net;

  IF has_cron AND has_net THEN
    SELECT jobid INTO existing_job_id
    FROM cron.job
    WHERE jobname = 'banglar-voice-ingest-14m'
    LIMIT 1;

    IF existing_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(existing_job_id);
    END IF;

    PERFORM cron.schedule(
      'banglar-voice-ingest-14m',
      '*/14 * * * *',
      $cron$
      SELECT net.http_post(
        url := COALESCE(
          (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'supabase_url' LIMIT 1),
          current_setting('app.settings.supabase_url', true)
        ) || '/functions/v1/ingest',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || COALESCE(
            (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'service_role_key' LIMIT 1),
            (SELECT ds.decrypted_secret
             FROM vault.decrypted_secrets ds
             JOIN public.api_vault v ON v.key_encrypted = ds.id
             WHERE v.service_name = 'NEWSROOM_INGEST_KEY'
               AND v.environment = 'prod'
               AND v.is_active = true
             LIMIT 1),
            ''
          )
        ),
        body := jsonb_build_object('trigger', 'pg_cron', 'cadence', '14m'),
        timeout_milliseconds := 30000
      );
      $cron$
    );
  END IF;
END $$;

-- 7. Reload PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
