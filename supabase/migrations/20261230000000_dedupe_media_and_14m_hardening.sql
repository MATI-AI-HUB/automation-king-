-- Idempotent zero-downtime hardening for:
--   1. 14-minute article publishing slot locking (conflict-free across pg_cron, Render, GitHub Actions)
--   2. DB-level media URL/hash and headline similarity deduplication
--   3. Daily 10-slot BDT broadcast video locking (GitHub Actions primary, Render 30m fallback)
--   4. Strict duplicate prevention on videos, video jobs, Facebook photo cards, and social posts
--
-- Safe to re-run in Supabase SQL Editor.

-- 1. Normalized media URL helper (strips query params like ?w=, ?resize=, tracking tags, trailing slashes)
CREATE OR REPLACE FUNCTION public.normalize_media_url(raw_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN raw_url IS NULL OR btrim(raw_url) = '' THEN ''
    ELSE lower(regexp_replace(split_part(split_part(btrim(raw_url), '#', 1), '?', 1), '/+$', ''))
  END;
$$;

-- 2. Normalized headline similarity key (removes punctuation, ZWJ/ZWNJ, whitespace; lowercases Latin)
CREATE OR REPLACE FUNCTION public.headline_similarity_key(raw_title text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN raw_title IS NULL OR btrim(raw_title) = '' THEN ''
    ELSE left(
      lower(
        regexp_replace(
          regexp_replace(raw_title, E'[\u200B-\u200D\uFEFF]', '', 'g'),
          E'[^[:alnum:]\u0980-\u09FF]+',
          '',
          'g'
        )
      ),
      120
    )
  END;
$$;

-- 3. Media asset registry: DB-level UNIQUE enforcement on normalized URLs and optional SHA-256 content hashes
-- (Must be created BEFORE is_image_recently_used() so SQL-language validation succeeds on fresh databases.)
CREATE TABLE IF NOT EXISTS public.media_asset_registry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_url text NOT NULL UNIQUE,
  asset_hash text,
  article_id uuid,
  source_name text,
  is_illustrative boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_media_asset_registry_hash
  ON public.media_asset_registry (asset_hash)
  WHERE asset_hash IS NOT NULL AND btrim(asset_hash) <> '';

ALTER TABLE public.media_asset_registry ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.register_media_asset(
  p_url text,
  p_hash text DEFAULT NULL,
  p_article_id uuid DEFAULT NULL,
  p_source_name text DEFAULT NULL,
  p_is_illustrative boolean DEFAULT false
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_norm text := public.normalize_media_url(p_url);
  v_rows integer := 0;
BEGIN
  IF v_norm = '' OR v_norm LIKE '%brand-fallback%' THEN
    RETURN true;
  END IF;
  INSERT INTO public.media_asset_registry (normalized_url, asset_hash, article_id, source_name, is_illustrative)
  VALUES (v_norm, NULLIF(btrim(p_hash), ''), p_article_id, p_source_name, COALESCE(p_is_illustrative, false))
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.register_media_asset(text, text, uuid, text, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_media_asset(text, text, uuid, text, boolean) TO service_role;

-- 4. Check whether a photo was already attached to a published article or media registry in the last N days
CREATE OR REPLACE FUNCTION public.is_image_recently_used(raw_url text, lookback_days integer DEFAULT 7)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.articles a
    WHERE a.status = 'published'
      AND a.published_at >= now() - make_interval(days => GREATEST(1, lookback_days))
      AND public.normalize_media_url(a.featured_image) <> ''
      AND public.normalize_media_url(a.featured_image) NOT LIKE '%brand-fallback%'
      AND public.normalize_media_url(a.featured_image) = public.normalize_media_url(raw_url)
  ) OR EXISTS (
    SELECT 1
    FROM public.media_asset_registry m
    WHERE m.normalized_url = public.normalize_media_url(raw_url)
      AND m.normalized_url <> ''
      AND m.normalized_url NOT LIKE '%brand-fallback%'
      AND m.created_at >= now() - make_interval(days => GREATEST(1, lookback_days))
  );
$$;

REVOKE ALL ON FUNCTION public.is_image_recently_used(text, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_image_recently_used(text, integer) TO service_role;

-- 5. Conflict-free 14-minute article publish slot locking (advisory lock + ON CONFLICT DO NOTHING)
CREATE TABLE IF NOT EXISTS public.article_publish_slots (
  window_key text PRIMARY KEY,
  claimed_by text NOT NULL,
  article_id uuid,
  claimed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.article_publish_slots ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.claim_article_publish_slot(
  p_window_key text,
  p_owner text DEFAULT 'pg_cron'
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows integer := 0;
  v_lock_id bigint := hashtextextended('bv_article_slot:' || COALESCE(p_window_key, ''), 0);
BEGIN
  IF p_window_key IS NULL OR btrim(p_window_key) = '' THEN
    RETURN false;
  END IF;
  IF NOT pg_try_advisory_xact_lock(v_lock_id) THEN
    RETURN false;
  END IF;
  INSERT INTO public.article_publish_slots (window_key, claimed_by)
  VALUES (btrim(p_window_key), COALESCE(NULLIF(btrim(p_owner), ''), 'unknown'))
  ON CONFLICT (window_key) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_article_publish_slot(text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_article_publish_slot(text, text) TO service_role;

-- 6. Conflict-free daily BDT broadcast video slot locking (GitHub Actions primary, Render 30m fallback)
CREATE TABLE IF NOT EXISTS public.video_slot_locks (
  slot_date_bdt date NOT NULL,
  slot_index integer NOT NULL CHECK (slot_index BETWEEN 1 AND 10),
  claimed_by text NOT NULL,
  article_id uuid,
  status text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'rendering', 'published', 'failed')),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (slot_date_bdt, slot_index)
);

ALTER TABLE public.video_slot_locks ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.claim_video_slot(
  p_date date,
  p_slot integer,
  p_owner text,
  p_article_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows integer := 0;
BEGIN
  IF p_date IS NULL OR p_slot IS NULL OR p_slot < 1 OR p_slot > 10 THEN
    RETURN false;
  END IF;
  -- Release stale unclaimed/failed locks older than 45 minutes only when retried by fallback owner.
  INSERT INTO public.video_slot_locks (slot_date_bdt, slot_index, claimed_by, article_id, status)
  VALUES (p_date, p_slot, COALESCE(NULLIF(btrim(p_owner), ''), 'unknown'), p_article_id, 'claimed')
  ON CONFLICT (slot_date_bdt, slot_index) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows > 0 THEN
    RETURN true;
  END IF;
  -- Allow explicit takeover only if the existing lock failed or went stale (>45 min without publishing).
  UPDATE public.video_slot_locks
     SET claimed_by = COALESCE(NULLIF(btrim(p_owner), ''), 'unknown'),
         article_id = COALESCE(p_article_id, article_id),
         status = 'claimed',
         updated_at = now()
   WHERE slot_date_bdt = p_date
     AND slot_index = p_slot
     AND (
       status = 'failed'
       OR (status IN ('claimed', 'rendering') AND updated_at < now() - interval '45 minutes')
     );
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_video_slot(date, integer, text, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_video_slot(date, integer, text, uuid) TO service_role;

-- 7. Supporting indexes for fast deduplication scans
CREATE INDEX IF NOT EXISTS idx_articles_published_norm_image
  ON public.articles (public.normalize_media_url(featured_image), published_at DESC)
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_articles_headline_key
  ON public.articles (public.headline_similarity_key(title_bn), published_at DESC)
  WHERE status = 'published';

-- 8. Guarded unique indexes on articles/social_posts (never abort migration if historic duplicates exist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_articles_headline_key_published'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.articles
     WHERE status = 'published' AND public.headline_similarity_key(title_bn) <> ''
     GROUP BY public.headline_similarity_key(title_bn) HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_articles_headline_key_published
      ON public.articles (public.headline_similarity_key(title_bn))
      WHERE status = 'published' AND public.headline_similarity_key(title_bn) <> '';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_social_posts_article_platform_published'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.social_posts
     WHERE status = 'published'
     GROUP BY article_id, platform HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_social_posts_article_platform_published
      ON public.social_posts (article_id, platform)
      WHERE status = 'published';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'uq_videos_slot_date_index'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.videos
     WHERE slot_date_bdt IS NOT NULL AND slot_index IS NOT NULL
     GROUP BY slot_date_bdt, slot_index HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_videos_slot_date_index
      ON public.videos (slot_date_bdt, slot_index)
      WHERE slot_date_bdt IS NOT NULL AND slot_index IS NOT NULL;
  END IF;
END $$;

-- 9. Strictly prevent duplicate non-failed video jobs for the same article
CREATE UNIQUE INDEX IF NOT EXISTS uq_video_generation_jobs_active_article
  ON public.video_generation_jobs (article_id)
  WHERE status IN ('queued', 'scripting', 'rendering', 'needs_review', 'publishing', 'published');

-- 10. Strictly prevent duplicate YouTube videos in public.videos
CREATE UNIQUE INDEX IF NOT EXISTS uq_videos_youtube_video_id_nonnull
  ON public.videos (youtube_video_id)
  WHERE youtube_video_id IS NOT NULL AND btrim(youtube_video_id) <> '';

-- 11. Strictly prevent duplicate Facebook article photo cards for the same article
CREATE UNIQUE INDEX IF NOT EXISTS uq_facebook_article_posts_article
  ON public.facebook_article_posts (article_id);

-- 12. Optional historic duplicate cleanup helper queries (run manually ONLY after review):
-- SELECT public.headline_similarity_key(title_bn), count(*) FROM public.articles WHERE status='published' GROUP BY 1 HAVING count(*)>1;
-- SELECT article_id, platform, count(*) FROM public.social_posts WHERE status='published' GROUP BY 1,2 HAVING count(*)>1;
