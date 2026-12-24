-- Banglar Voice Studio: Idempotent schema sync for videos table & PostgREST cache reload
-- Fixes PGRST204: "Could not find the 'category' column of 'videos' in the schema cache"
-- Safe to run multiple times on Supabase SQL Editor.

-- 1. Ensure studio.videos has all expected columns
DO $$
BEGIN
  IF to_regclass('studio.videos') IS NOT NULL THEN
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'বাংলাদেশ';
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS duration_label TEXT NOT NULL DEFAULT '০১:০০';
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS screen_label_bn TEXT NOT NULL DEFAULT 'প্রতীকী ছবি';
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS tasl_credit TEXT NOT NULL DEFAULT '';
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS published_at_label TEXT NOT NULL DEFAULT '';
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE studio.videos ADD COLUMN IF NOT EXISTS created_at_utc BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW())::BIGINT * 1000);
    ALTER TABLE studio.videos ALTER COLUMN category SET DEFAULT 'বাংলাদেশ';
  END IF;

  -- 2. Also patch public.videos if PostgREST is targeting public schema
  IF to_regclass('public.videos') IS NOT NULL THEN
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'বাংলাদেশ';
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS duration_label TEXT NOT NULL DEFAULT '০১:০০';
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS screen_label_bn TEXT NOT NULL DEFAULT 'প্রতীকী ছবি';
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS tasl_credit TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS published_at_label TEXT NOT NULL DEFAULT '';
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE public.videos ADD COLUMN IF NOT EXISTS created_at_utc BIGINT NOT NULL DEFAULT (EXTRACT(EPOCH FROM NOW())::BIGINT * 1000);
    ALTER TABLE public.videos ALTER COLUMN category SET DEFAULT 'বাংলাদেশ';
  END IF;
END $$;

-- 3. Reclassify foreign wire articles mistakenly stored as 'national'
DO $$
BEGIN
  IF to_regclass('studio.articles') IS NOT NULL THEN
    UPDATE studio.articles
    SET category = 'international'
    WHERE LOWER(category) IN ('national', 'জাতীয়')
      AND (
        LOWER(COALESCE(source_name, '')) ~ '(bbc|guardian|hindu|france\s*24|dw\s|npr|al\s*jazeera|reuters|associated\s*press|\bap\b|cnn|nytimes|new york times|washington post)'
        OR COALESCE(headline_bn, '') ~ '(ট্রাম্প|ইউক্রেন|পাকিস্তান|সিঙ্গাপুর|বোটসোয়ানা|অ্যান্ডি বার্নহাম|স্কটল্যান্ড|ইসরায়েল|ইসরায়েল|গাজা|যুক্তরাষ্ট্র|ফ্র্যাঙ্কি ভ্যালি|তালিবান|তালেবান)'
      )
      AND COALESCE(headline_bn, '') !~ '(বাংলাদেশ|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ|শেখ হাসিনা|মেট্রোরেল|পদ্মা সেতু)';
  END IF;

  IF to_regclass('public.articles') IS NOT NULL THEN
    UPDATE public.articles
    SET category = 'international'
    WHERE LOWER(category) IN ('national', 'জাতীয়')
      AND (
        LOWER(COALESCE(source_name, '')) ~ '(bbc|guardian|hindu|france\s*24|dw\s|npr|al\s*jazeera|reuters|associated\s*press|\bap\b|cnn|nytimes|new york times|washington post)'
        OR COALESCE(headline_bn, '') ~ '(ট্রাম্প|ইউক্রেন|পাকিস্তান|সিঙ্গাপুর|বোটসোয়ানা|অ্যান্ডি বার্নহাম|স্কটল্যান্ড|ইসরায়েল|ইসরায়েল|গাজা|যুক্তরাষ্ট্র|ফ্র্যাঙ্কি ভ্যালি|তালিবান|তালেবান)'
      )
      AND COALESCE(headline_bn, '') !~ '(বাংলাদেশ|ঢাকা|চট্টগ্রাম|সিলেট|রাজশাহী|খুলনা|বরিশাল|রংপুর|ময়মনসিংহ|ময়মনসিংহ|শেখ হাসিনা|মেট্রোরেল|পদ্মা সেতু)';
  END IF;
END $$;

-- 4. Force Supabase PostgREST to reload its schema cache immediately
NOTIFY pgrst, 'reload schema';
