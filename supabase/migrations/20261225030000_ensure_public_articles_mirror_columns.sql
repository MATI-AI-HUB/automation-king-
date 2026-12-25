-- Guarantee public.articles has all mirror + ingest v2.1 columns and reload PostgREST cache.
-- Resolves PGRST204: "Could not find the 'image_url' column of 'articles' in the schema cache"
-- Safe and idempotent to run multiple times.

DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles
      ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      ADD COLUMN IF NOT EXISTS slug TEXT,
      ADD COLUMN IF NOT EXISTS headline_bn TEXT,
      ADD COLUMN IF NOT EXISTS deck_bn TEXT,
      ADD COLUMN IF NOT EXISTS body_paragraphs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS title_en TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS content_en TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_url TEXT,
      ADD COLUMN IF NOT EXISTS thumbnail_url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS featured_image TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS image_alt TEXT,
      ADD COLUMN IF NOT EXISTS caption_bn TEXT,
      ADD COLUMN IF NOT EXISTS photo_credit TEXT,
      ADD COLUMN IF NOT EXISTS aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      ADD COLUMN IF NOT EXISTS image_width INTEGER NOT NULL DEFAULT 1280,
      ADD COLUMN IF NOT EXISTS image_height INTEGER NOT NULL DEFAULT 720,
      ADD COLUMN IF NOT EXISTS published_label TEXT,
      ADD COLUMN IF NOT EXISTS published_at_bdt TEXT,
      ADD COLUMN IF NOT EXISTS read_minutes TEXT,
      ADD COLUMN IF NOT EXISTS audio_duration_sec INTEGER NOT NULL DEFAULT 60,
      ADD COLUMN IF NOT EXISTS audio_duration_label TEXT,
      ADD COLUMN IF NOT EXISTS anchor_script_bn TEXT,
      ADD COLUMN IF NOT EXISTS source_name TEXT,
      ADD COLUMN IF NOT EXISTS source_url TEXT,
      ADD COLUMN IF NOT EXISTS word_count INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS is_breaking BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS audio_url TEXT,
      ADD COLUMN IF NOT EXISTS screen_label_bn TEXT,
      ADD COLUMN IF NOT EXISTS created_at_utc BIGINT;

    UPDATE public.articles
    SET headline_bn = title_bn
    WHERE headline_bn IS NULL AND title_bn IS NOT NULL;

    UPDATE public.articles
    SET image_url = COALESCE(NULLIF(featured_image, ''), NULLIF(thumbnail_url, ''))
    WHERE (image_url IS NULL OR btrim(image_url) = '')
      AND (COALESCE(featured_image, '') <> '' OR COALESCE(thumbnail_url, '') <> '');
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
