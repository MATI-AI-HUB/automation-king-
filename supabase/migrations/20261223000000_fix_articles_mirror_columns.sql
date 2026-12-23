-- Non-destructive schema alignment for public.articles cloud mirror (resolves PGRST204)
-- Preserves existing title_bn/content_bn columns while adding mirror columns used by
-- apps/banglar-voice-studio/server/memory.ts.
--
-- Verification SQL (run in Supabase SQL Editor after applying):
--   SELECT column_name, data_type
--   FROM information_schema.columns
--   WHERE table_schema = 'public'
--     AND table_name = 'articles'
--     AND column_name IN (
--       'tenant_id', 'slug', 'headline_bn', 'deck_bn', 'body_paragraphs_json',
--       'image_url', 'source_url', 'is_breaking', 'created_at_utc'
--     )
--   ORDER BY column_name;
--   NOTIFY pgrst, 'reload schema';

ALTER TABLE public.articles
  ADD COLUMN IF NOT EXISTS tenant_id text NOT NULL DEFAULT 'banglarvoice-main',
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS headline_bn text,
  ADD COLUMN IF NOT EXISTS deck_bn text,
  ADD COLUMN IF NOT EXISTS body_paragraphs_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS image_alt text,
  ADD COLUMN IF NOT EXISTS caption_bn text,
  ADD COLUMN IF NOT EXISTS photo_credit text,
  ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '16:9',
  ADD COLUMN IF NOT EXISTS image_width integer NOT NULL DEFAULT 1280,
  ADD COLUMN IF NOT EXISTS image_height integer NOT NULL DEFAULT 720,
  ADD COLUMN IF NOT EXISTS published_label text,
  ADD COLUMN IF NOT EXISTS read_minutes text,
  ADD COLUMN IF NOT EXISTS audio_duration_sec integer NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS audio_duration_label text,
  ADD COLUMN IF NOT EXISTS anchor_script_bn text,
  ADD COLUMN IF NOT EXISTS source_name text,
  ADD COLUMN IF NOT EXISTS source_url text,
  ADD COLUMN IF NOT EXISTS is_breaking boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS audio_url text,
  ADD COLUMN IF NOT EXISTS screen_label_bn text,
  ADD COLUMN IF NOT EXISTS created_at_utc bigint;

UPDATE public.articles
SET headline_bn = title_bn
WHERE headline_bn IS NULL AND title_bn IS NOT NULL;

NOTIFY pgrst, 'reload schema';
