-- Idempotent fix for:
--   1. Telegram video cross-posting (`post_videos_to_telegram()` no longer filters exclusively
--      for `claimed_by = 'bv-renderer'`, checks both TELEGRAM_* and SOCIAL_TELEGRAM_* vault
--      secrets, and avoids double-posting when direct 9:16 sendVideo already succeeded).
--   2. Unified `public.media_asset_registry` columns/indexes/RPC compatible across both
--      article/editorial-card URL deduplication and SHA-256 video/image hash checks.

DO $$
BEGIN
  CREATE TABLE IF NOT EXISTS public.media_asset_registry (
    id uuid DEFAULT gen_random_uuid(),
    normalized_url text,
    source_url text,
    asset_hash text,
    article_id uuid,
    source_name text,
    is_illustrative boolean NOT NULL DEFAULT false,
    used_in_video_slot text,
    used_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now()
  );

  ALTER TABLE public.media_asset_registry
    ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid(),
    ADD COLUMN IF NOT EXISTS normalized_url text,
    ADD COLUMN IF NOT EXISTS source_url text,
    ADD COLUMN IF NOT EXISTS asset_hash text,
    ADD COLUMN IF NOT EXISTS article_id uuid,
    ADD COLUMN IF NOT EXISTS source_name text,
    ADD COLUMN IF NOT EXISTS is_illustrative boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS used_in_video_slot text,
    ADD COLUMN IF NOT EXISTS used_at timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

  -- Relax NOT NULL on normalized_url unless it is part of a primary key so hash-only video
  -- asset inserts never fail with 23502, and backfill normalized_url from source_url.
  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'media_asset_registry'
       AND column_name = 'normalized_url'
       AND is_nullable = 'NO'
  ) AND NOT EXISTS (
    SELECT 1
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
     WHERE tc.table_schema = 'public'
       AND tc.table_name = 'media_asset_registry'
       AND tc.constraint_type = 'PRIMARY KEY'
       AND kcu.column_name = 'normalized_url'
  ) THEN
    ALTER TABLE public.media_asset_registry ALTER COLUMN normalized_url DROP NOT NULL;
  END IF;

  IF to_regprocedure('public.normalize_media_url(text)') IS NOT NULL THEN
    UPDATE public.media_asset_registry
       SET normalized_url = NULLIF(public.normalize_media_url(source_url), '')
     WHERE (normalized_url IS NULL OR btrim(normalized_url) = '')
       AND source_url IS NOT NULL
       AND btrim(source_url) <> '';
  END IF;

  CREATE INDEX IF NOT EXISTS idx_media_asset_registry_used_at
    ON public.media_asset_registry (used_at DESC);

  CREATE INDEX IF NOT EXISTS idx_media_asset_registry_created_at
    ON public.media_asset_registry (created_at DESC);

  IF NOT EXISTS (
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'media_asset_registry'
       AND indexname = 'uq_media_asset_registry_norm_url'
  ) AND NOT EXISTS (
    SELECT 1
      FROM public.media_asset_registry
     WHERE normalized_url IS NOT NULL AND btrim(normalized_url) <> ''
     GROUP BY normalized_url HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_media_asset_registry_norm_url
      ON public.media_asset_registry (normalized_url)
      WHERE normalized_url IS NOT NULL AND btrim(normalized_url) <> '';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_indexes
     WHERE schemaname = 'public'
       AND tablename = 'media_asset_registry'
       AND indexname = 'uq_media_asset_registry_hash'
  ) AND NOT EXISTS (
    SELECT 1
      FROM public.media_asset_registry
     WHERE asset_hash IS NOT NULL AND btrim(asset_hash) <> ''
     GROUP BY asset_hash HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_media_asset_registry_hash
      ON public.media_asset_registry (asset_hash)
      WHERE asset_hash IS NOT NULL AND btrim(asset_hash) <> '';
  END IF;
END $$;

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
  v_norm text := CASE
    WHEN to_regprocedure('public.normalize_media_url(text)') IS NOT NULL
      THEN public.normalize_media_url(p_url)
    ELSE lower(regexp_replace(split_part(split_part(btrim(coalesce(p_url, '')), '#', 1), '?', 1), '/+$', ''))
  END;
  v_hash text := NULLIF(btrim(coalesce(p_hash, '')), '');
  v_rows integer := 0;
BEGIN
  IF (v_norm = '' OR v_norm LIKE '%brand-fallback%') AND v_hash IS NULL THEN
    RETURN true;
  END IF;

  IF v_hash IS NULL THEN
    v_hash := 'url:' || md5(v_norm);
  END IF;

  INSERT INTO public.media_asset_registry (
    normalized_url,
    source_url,
    asset_hash,
    article_id,
    source_name,
    is_illustrative,
    used_at
  )
  VALUES (
    NULLIF(v_norm, ''),
    NULLIF(btrim(coalesce(p_url, '')), ''),
    v_hash,
    p_article_id,
    p_source_name,
    COALESCE(p_is_illustrative, false),
    now()
  )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.register_media_asset(text, text, uuid, text, boolean) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_media_asset(text, text, uuid, text, boolean) TO service_role;

-- Update Telegram video fallback poster so GitHub Actions HQ Studio videos AND bv-renderer
-- videos both cross-post cleanly if direct 9:16 sendVideo did not already publish them.
CREATE OR REPLACE FUNCTION public.post_videos_to_telegram()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'pg_temp'
AS $fn$
DECLARE
  bot text;
  chat text;
  v record;
BEGIN
  IF to_regclass('public.telegram_video_posts') IS NULL OR to_regclass('public.videos') IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.telegram_video_posts p
     SET confirmed = true
    FROM net._http_response r
   WHERE r.id = p.request_id
     AND r.status_code = 200
     AND NOT p.confirmed;

  SELECT regexp_replace(decrypted_secret, '\s', '', 'g') INTO bot
    FROM vault.decrypted_secrets
   WHERE name IN ('TELEGRAM_BOT_TOKEN', 'SOCIAL_TELEGRAM_BOT_TOKEN')
   ORDER BY CASE name WHEN 'TELEGRAM_BOT_TOKEN' THEN 1 ELSE 2 END
   LIMIT 1;

  SELECT regexp_replace(decrypted_secret, '\s', '', 'g') INTO chat
    FROM vault.decrypted_secrets
   WHERE name IN ('TELEGRAM_CHANNEL_ID', 'SOCIAL_TELEGRAM_CHANNEL_ID')
   ORDER BY CASE name WHEN 'TELEGRAM_CHANNEL_ID' THEN 1 ELSE 2 END
   LIMIT 1;

  IF bot IS NULL OR bot = '' OR chat IS NULL OR chat = '' THEN
    RETURN;
  END IF;

  FOR v IN
    SELECT d.youtube_id, d.title_bn, d.thumbnail_url
      FROM public.videos d
      LEFT JOIN public.video_generation_jobs j ON j.video_id = d.id
      LEFT JOIN public.telegram_video_posts p ON p.youtube_id = d.youtube_id
     WHERE d.status = 'published'
       AND d.youtube_id IS NOT NULL
       AND btrim(d.youtube_id) <> ''
       AND d.created_at > now() - interval '12 hours'
       AND (
         j.article_id IS NULL
         OR NOT EXISTS (
           SELECT 1
             FROM public.social_posts sp
            WHERE sp.article_id = j.article_id
              AND sp.platform = 'telegram'
              AND sp.status = 'published'
         )
       )
       AND (
         p.youtube_id IS NULL
         OR (NOT p.confirmed AND p.attempts < 24 AND p.sent_at < now() - interval '30 minutes')
       )
     ORDER BY d.created_at
     LIMIT 3
  LOOP
    INSERT INTO public.telegram_video_posts AS t (youtube_id, request_id, attempts, sent_at)
    VALUES (
      v.youtube_id,
      net.http_post(
        url := 'https://api.telegram.org/bot' || bot || '/sendPhoto',
        body := jsonb_build_object(
          'chat_id', chat,
          'parse_mode', 'HTML',
          'photo', coalesce(nullif(v.thumbnail_url, ''), 'https://i.ytimg.com/vi/' || v.youtube_id || '/hqdefault.jpg'),
          'caption',
            '<b>' || replace(replace(replace(left(coalesce(v.title_bn, 'Banglar Voice Video'), 700), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</b>'
            || E'\n\nhttps://www.youtube.com/watch?v=' || v.youtube_id
            || E'\n\n© Banglar Voice | বাংলার ভয়েস · এআই উপস্থাপক'
        ),
        timeout_milliseconds := 30000
      ),
      1,
      now()
    )
    ON CONFLICT (youtube_id) DO UPDATE
      SET request_id = excluded.request_id,
          attempts = t.attempts + 1,
          sent_at = now();
  END LOOP;
END
$fn$;

NOTIFY pgrst, 'reload schema';
