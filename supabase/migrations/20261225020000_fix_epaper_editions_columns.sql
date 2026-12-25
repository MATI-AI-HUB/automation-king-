-- Align public.epaper_editions and studio.epaper_editions mirror columns (fixes PGRST204 edition_label_bn)
-- Idempotent and safe to run multiple times.

DO $$
BEGIN
  IF to_regclass('public.epaper_editions') IS NOT NULL THEN
    ALTER TABLE public.epaper_editions
      ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      ADD COLUMN IF NOT EXISTS edition_date TEXT,
      ADD COLUMN IF NOT EXISTS edition_label_bn TEXT,
      ADD COLUMN IF NOT EXISTS lead_headline_bn TEXT,
      ADD COLUMN IF NOT EXISTS lead_summary_bn TEXT,
      ADD COLUMN IF NOT EXISTS page_count INTEGER NOT NULL DEFAULT 8,
      ADD COLUMN IF NOT EXISTS sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS cover_image_url TEXT,
      ADD COLUMN IF NOT EXISTS tasl_credit TEXT,
      ADD COLUMN IF NOT EXISTS created_at_utc BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW())::BIGINT * 1000);
  END IF;

  IF to_regclass('studio.epaper_editions') IS NOT NULL THEN
    ALTER TABLE studio.epaper_editions
      ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'banglarvoice-main',
      ADD COLUMN IF NOT EXISTS edition_date TEXT,
      ADD COLUMN IF NOT EXISTS edition_label_bn TEXT,
      ADD COLUMN IF NOT EXISTS lead_headline_bn TEXT,
      ADD COLUMN IF NOT EXISTS lead_summary_bn TEXT,
      ADD COLUMN IF NOT EXISTS page_count INTEGER NOT NULL DEFAULT 8,
      ADD COLUMN IF NOT EXISTS sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS cover_image_url TEXT,
      ADD COLUMN IF NOT EXISTS tasl_credit TEXT,
      ADD COLUMN IF NOT EXISTS created_at_utc BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW())::BIGINT * 1000);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
