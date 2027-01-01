-- Fix Supabase HTTP 400 / SQLSTATE 42P10 on PostgREST `on_conflict=youtube_id` upserts
-- and add idempotent editorial photocard tracking columns to articles.
--
-- Root cause of 42P10:
--   `supabase/migrations/20260925_newsroom_automation.sql` created only a PARTIAL
--   unique index on public.videos (youtube_id) WHERE youtube_id IS NOT NULL AND youtube_id <> ''.
--   PostgreSQL rejects `ON CONFLICT (youtube_id)` / PostgREST `?on_conflict=youtube_id`
--   with 42P10 unless a NON-PARTIAL UNIQUE constraint or unique index exists on (youtube_id).
--   In PostgreSQL, a standard UNIQUE constraint allows unlimited NULL rows while
--   enforcing uniqueness on all non-null values.
--
-- Also ensures `studio.videos` (used when DB_SCHEMA=studio on Render) has the same
-- non-partial UNIQUE (youtube_id) constraint, and safely adds `card_published_at`
-- and `fb_post_id` columns to `articles` for the decoupled photocard publisher.

-- 1. public.videos: normalize blanks, dedupe keeping newest, add non-partial UNIQUE (youtube_id)
DO $$
DECLARE
  has_non_partial_uq boolean := false;
BEGIN
  IF to_regclass('public.videos') IS NULL THEN
    RETURN;
  END IF;

  -- Guarantee the conflict column exists
  ALTER TABLE public.videos
    ADD COLUMN IF NOT EXISTS youtube_id text;

  -- Normalize empty/whitespace strings to NULL so UNIQUE allows multiple unpublished rows
  UPDATE public.videos
     SET youtube_id = NULL
   WHERE youtube_id IS NOT NULL
     AND btrim(youtube_id) = '';

  -- Re-point foreign keys from duplicate loser rows to the winning (newest) row
  -- and delete the duplicate rows safely.
  IF to_regclass('public.video_generation_jobs') IS NOT NULL THEN
    WITH ranked AS (
      SELECT
        id,
        FIRST_VALUE(id) OVER (
          PARTITION BY youtube_id
          ORDER BY published_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
        ) AS keeper_id,
        ROW_NUMBER() OVER (
          PARTITION BY youtube_id
          ORDER BY published_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
        ) AS rn
      FROM public.videos
      WHERE youtube_id IS NOT NULL
    ),
    dupes AS (
      SELECT id AS loser_id, keeper_id FROM ranked WHERE rn > 1
    )
    UPDATE public.video_generation_jobs j
       SET video_id = d.keeper_id
      FROM dupes d
     WHERE j.video_id = d.loser_id;
  END IF;

  IF to_regclass('public.video_distribution_jobs') IS NOT NULL THEN
    WITH ranked AS (
      SELECT
        id,
        FIRST_VALUE(id) OVER (
          PARTITION BY youtube_id
          ORDER BY published_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
        ) AS keeper_id,
        ROW_NUMBER() OVER (
          PARTITION BY youtube_id
          ORDER BY published_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
        ) AS rn
      FROM public.videos
      WHERE youtube_id IS NOT NULL
    ),
    dupes AS (
      SELECT id AS loser_id, keeper_id FROM ranked WHERE rn > 1
    )
    UPDATE public.video_distribution_jobs dj
       SET video_id = d.keeper_id
      FROM dupes d
     WHERE dj.video_id = d.loser_id
       AND NOT EXISTS (
         SELECT 1
           FROM public.video_distribution_jobs existing
          WHERE existing.video_id = d.keeper_id
            AND existing.platform = dj.platform
            AND COALESCE(existing.platform_account_id, '') = COALESCE(dj.platform_account_id, '')
       );
  END IF;

  WITH ranked AS (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY youtube_id
        ORDER BY published_at DESC NULLS LAST,
                 created_at DESC NULLS LAST,
                 id DESC
      ) AS rn
    FROM public.videos
    WHERE youtube_id IS NOT NULL
  )
  DELETE FROM public.videos v
   USING ranked r
   WHERE v.id = r.id
     AND r.rn > 1;

  -- Check whether a NON-PARTIAL single-column UNIQUE index/constraint already exists on (youtube_id)
  SELECT EXISTS (
    SELECT 1
      FROM pg_index i
      JOIN pg_class tbl ON tbl.oid = i.indrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = i.indkey[0]
     WHERE ns.nspname = 'public'
       AND tbl.relname = 'videos'
       AND i.indisunique
       AND i.indisvalid
       AND i.indpred IS NULL
       AND i.indnkeyatts = 1
       AND array_length(i.indkey::int[], 1) = 1
       AND a.attname = 'youtube_id'
  ) INTO has_non_partial_uq;

  IF NOT has_non_partial_uq THEN
    -- Ensure no name collision with a non-constraint index
    IF EXISTS (
      SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = 'videos_youtube_id_key'
         AND c.relkind = 'i'
    ) AND NOT EXISTS (
      SELECT 1
        FROM pg_constraint con
        JOIN pg_class tbl ON tbl.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = tbl.relnamespace
       WHERE n.nspname = 'public'
         AND tbl.relname = 'videos'
         AND con.conname = 'videos_youtube_id_key'
    ) THEN
      DROP INDEX IF EXISTS public.videos_youtube_id_key;
    END IF;

    ALTER TABLE public.videos
      ADD CONSTRAINT videos_youtube_id_key UNIQUE (youtube_id);
  END IF;

  -- Remove superseded partial unique index now that non-partial UNIQUE constraint covers it
  DROP INDEX IF EXISTS public.videos_youtube_id_uidx;
END $$;

-- 2. studio.videos: mirror non-partial UNIQUE (youtube_id) constraint when isolated schema exists
DO $$
DECLARE
  has_non_partial_uq boolean := false;
BEGIN
  IF to_regclass('studio.videos') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE studio.videos
    ADD COLUMN IF NOT EXISTS youtube_id text;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'studio'
       AND table_name = 'videos'
       AND column_name = 'youtube_video_id'
  ) THEN
    EXECUTE $sql$
      UPDATE studio.videos
         SET youtube_id = youtube_video_id
       WHERE youtube_id IS NULL
         AND youtube_video_id IS NOT NULL
         AND btrim(youtube_video_id) <> ''
    $sql$;
  END IF;

  UPDATE studio.videos
     SET youtube_id = NULL
   WHERE youtube_id IS NOT NULL
     AND btrim(youtube_id) = '';

  WITH ranked AS (
    SELECT
      id,
      ROW_NUMBER() OVER (
        PARTITION BY youtube_id
        ORDER BY created_at_utc DESC NULLS LAST,
                 id DESC
      ) AS rn
    FROM studio.videos
    WHERE youtube_id IS NOT NULL
  )
  DELETE FROM studio.videos v
   USING ranked r
   WHERE v.id = r.id
     AND r.rn > 1;

  SELECT EXISTS (
    SELECT 1
      FROM pg_index i
      JOIN pg_class tbl ON tbl.oid = i.indrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
      JOIN pg_attribute a ON a.attrelid = tbl.oid AND a.attnum = i.indkey[0]
     WHERE ns.nspname = 'studio'
       AND tbl.relname = 'videos'
       AND i.indisunique
       AND i.indisvalid
       AND i.indpred IS NULL
       AND i.indnkeyatts = 1
       AND array_length(i.indkey::int[], 1) = 1
       AND a.attname = 'youtube_id'
  ) INTO has_non_partial_uq;

  IF NOT has_non_partial_uq THEN
    ALTER TABLE studio.videos
      ADD CONSTRAINT studio_videos_youtube_id_key UNIQUE (youtube_id);
  END IF;
END $$;

-- 3. Editorial photocard tracking columns on public.articles (and studio.articles if present)
DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles
      ADD COLUMN IF NOT EXISTS card_published_at timestamptz,
      ADD COLUMN IF NOT EXISTS fb_post_id text;

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'is_breaking'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'published_at'
    ) AND EXISTS (
      SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'articles' AND column_name = 'status'
    ) THEN
      CREATE INDEX IF NOT EXISTS idx_articles_unposted_editorial_cards
        ON public.articles (is_breaking DESC NULLS LAST, published_at DESC)
        WHERE status = 'published' AND card_published_at IS NULL;
    END IF;
  END IF;

  IF to_regclass('studio.articles') IS NOT NULL THEN
    ALTER TABLE studio.articles
      ADD COLUMN IF NOT EXISTS card_published_at timestamptz,
      ADD COLUMN IF NOT EXISTS fb_post_id text;
  END IF;
END $$;

-- 4. Refresh PostgREST schema cache immediately
NOTIFY pgrst, 'reload schema';
