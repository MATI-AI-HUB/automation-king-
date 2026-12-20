DO $$
DECLARE
  target_schema text;
BEGIN
  FOREACH target_schema IN ARRAY ARRAY['studio', 'public'] LOOP
    IF to_regclass(format('%I.field_submissions', target_schema)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %I.field_submissions ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT ''pending_review''', target_schema);
      EXECUTE format('ALTER TABLE %I.field_submissions ADD COLUMN IF NOT EXISTS reviewed_by_role TEXT', target_schema);
      EXECUTE format('ALTER TABLE %I.field_submissions ADD COLUMN IF NOT EXISTS reviewed_at_utc BIGINT', target_schema);
      EXECUTE format('ALTER TABLE %I.field_submissions ADD COLUMN IF NOT EXISTS review_note TEXT', target_schema);
    END IF;
  END LOOP;
END $$;
