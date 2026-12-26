-- Align public.articles published word-count CHECK constraint with ingest v3.3
-- Bengali words are denser (~10-12 chars/word vs ~6 in English), so crisp
-- BBC Bangla-length AI reports (2,200-2,600 chars) average 180-260 words.
-- Safe and idempotent; preserves articles_no_demo_check and articles_status_check.

DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles
      DROP CONSTRAINT IF EXISTS articles_published_word_count_check;

    ALTER TABLE public.articles
      ADD CONSTRAINT articles_published_word_count_check
      CHECK (status <> 'published' OR word_count >= 180);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
