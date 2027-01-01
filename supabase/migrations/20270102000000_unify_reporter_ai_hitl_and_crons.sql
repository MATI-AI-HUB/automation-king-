-- Unify Track A (Studio/Express) & Track B (Supabase) Reporter -> AI -> HITL -> Publish Pipeline
-- Idempotent, zero-downtime, $0/month free-tier compatible.
--
-- What this migration does:
--   1. Adds 'needs_info' and 'ready_for_approval' values to public.report_status enum.
--   2. Adds ai_missing_fields (jsonb), ai_feedback_bn (text), needs_info_at (timestamptz),
--      and source_submission_id (text, unique when non-null) to public.field_reports.
--   3. Expands public.notifications.type CHECK constraint to allow 'needs_info' and
--      'ready_for_approval', and adds delivery tracking columns for $0 Telegram fan-out.
--   4. Updates public.enforce_field_report_hardening() to allow reporters to fix & resend
--      their own 'needs_info' reports back to 'pending_review' (while keeping ai_* locked).
--   5. Adds an idempotent pg_net AFTER INSERT / UPDATE trigger invoking ai-process-report
--      whenever a report enters 'pending_review'.
--   6. Replaces hardcoded http://localhost:10000 in pg_cron jobs with
--      https://banglar-voice-api.onrender.com.
--   7. Adds public.notification_fanout_tick() for $0/month Telegram editor/admin alerts.
--
-- Note: Preserves existing trg_field_report_to_pending_article (status='pending', human_verified=false).

-- 1. Enum values (must run outside explicit transaction blocks if executed via psql -1)
ALTER TYPE public.report_status ADD VALUE IF NOT EXISTS 'needs_info';
ALTER TYPE public.report_status ADD VALUE IF NOT EXISTS 'ready_for_approval';

-- 2. New AI completeness & Track A bridge columns on public.field_reports
ALTER TABLE IF EXISTS public.field_reports
  ADD COLUMN IF NOT EXISTS ai_missing_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS ai_feedback_bn text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS needs_info_at timestamptz,
  ADD COLUMN IF NOT EXISTS source_submission_id text,
  ADD COLUMN IF NOT EXISTS credit_attribution text NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS field_reports_source_submission_uidx
  ON public.field_reports (source_submission_id)
  WHERE source_submission_id IS NOT NULL AND source_submission_id <> '';

CREATE INDEX IF NOT EXISTS field_reports_needs_info_idx
  ON public.field_reports (reporter_id, needs_info_at DESC)
  WHERE status::text = 'needs_info';

-- 3. Notifications constraint + fan-out delivery tracking
DO $$
DECLARE
  v_conname text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    RETURN;
  END IF;

  ALTER TABLE public.notifications
    ADD COLUMN IF NOT EXISTS delivered_at timestamptz,
    ADD COLUMN IF NOT EXISTS delivery_channel text;

  FOR v_conname IN
    SELECT con.conname
      FROM pg_constraint con
      JOIN pg_class tbl ON tbl.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
     WHERE ns.nspname = 'public'
       AND tbl.relname = 'notifications'
       AND con.contype = 'c'
       AND pg_get_constraintdef(con.oid) ILIKE '%report_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;

  ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('breaking', 'approved_for_live', 'comment', 'report_status', 'needs_info', 'ready_for_approval', 'subscription'));

  CREATE INDEX IF NOT EXISTS idx_notifications_undelivered
    ON public.notifications (created_at ASC)
    WHERE delivered_at IS NULL AND type IN ('needs_info', 'ready_for_approval', 'report_status');
END $$;

-- 4. Update enforce_field_report_hardening() to allow needs_info -> pending_review Fix & Resend
CREATE OR REPLACE FUNCTION public.enforce_field_report_hardening()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role public.app_role;
  v_actor uuid := auth.uid();
  v_request_role text := auth.role();
  v_old_status text;
  v_new_status text;
BEGIN
  v_new_status := NEW.status::text;

  IF TG_OP = 'INSERT' THEN
    IF v_request_role = 'service_role' THEN
      IF v_new_status = 'pending_review' THEN
        INSERT INTO public.audit_log(actor_id, action, detail)
        VALUES (NULL, 'field_report_status_change', jsonb_build_object(
          'report_id', NEW.id, 'from_status', NULL, 'to_status', v_new_status, 'actor_role', 'service_role'));
      END IF;
      RETURN NEW;
    END IF;

    IF v_request_role IS DISTINCT FROM 'authenticated' OR v_actor IS NULL THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='authenticated reporter required';
    END IF;
    SELECT public.current_app_role() INTO v_role;
    IF v_role NOT IN ('citizen_reporter'::public.app_role, 'staff_reporter'::public.app_role) THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='reporter role required';
    END IF;
    IF NEW.reporter_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='reporter_id must equal auth.uid()';
    END IF;
    IF v_new_status NOT IN ('draft', 'pending_review') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='report insert status must be draft or pending_review';
    END IF;
    NEW.ai_score := NULL;
    NEW.ai_transcript := '';
    NEW.ai_summary := '';
    NEW.ai_translation_en := '';
    NEW.ai_duplicate_of := NULL;
    NEW.ai_missing_fields := '[]'::jsonb;
    NEW.ai_feedback_bn := '';
    NEW.needs_info_at := NULL;
    IF v_new_status = 'pending_review' THEN
      INSERT INTO public.audit_log(actor_id, action, detail)
      VALUES (v_actor, 'field_report_status_change', jsonb_build_object(
        'report_id', NEW.id, 'from_status', NULL, 'to_status', v_new_status, 'actor_role', v_request_role));
    END IF;
    RETURN NEW;
  END IF;

  v_old_status := OLD.status::text;

  IF v_request_role = 'service_role' THEN
    IF v_new_status IS DISTINCT FROM v_old_status THEN
      INSERT INTO public.audit_log(actor_id, action, detail)
      VALUES (NULL, 'field_report_status_change', jsonb_build_object(
        'report_id', OLD.id, 'from_status', v_old_status, 'to_status', v_new_status, 'actor_role', 'service_role'));
    END IF;
    RETURN NEW;
  END IF;

  v_role := public.current_app_role();
  IF v_role IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='profile role required';
  END IF;

  IF v_role NOT IN ('desk_editor'::public.app_role, 'chief_editor'::public.app_role, 'admin'::public.app_role) THEN
    IF v_actor IS NULL
       OR v_role NOT IN ('citizen_reporter'::public.app_role, 'staff_reporter'::public.app_role)
       OR OLD.reporter_id IS DISTINCT FROM v_actor
       OR v_old_status NOT IN ('draft', 'needs_info')
       OR v_new_status <> 'pending_review' THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='reporter UPDATE must be own draft or needs_info to pending_review';
    END IF;

    -- AI columns & immutable identity columns are always locked against reporter edits.
    IF NEW.reporter_id IS DISTINCT FROM OLD.reporter_id
       OR NEW.ai_score IS DISTINCT FROM OLD.ai_score
       OR NEW.ai_transcript IS DISTINCT FROM OLD.ai_transcript
       OR NEW.ai_summary IS DISTINCT FROM OLD.ai_summary
       OR NEW.ai_translation_en IS DISTINCT FROM OLD.ai_translation_en
       OR NEW.ai_duplicate_of IS DISTINCT FROM OLD.ai_duplicate_of
       OR NEW.ai_missing_fields IS DISTINCT FROM OLD.ai_missing_fields
       OR NEW.ai_feedback_bn IS DISTINCT FROM OLD.ai_feedback_bn
       OR NEW.needs_info_at IS DISTINCT FROM OLD.needs_info_at
       OR NEW.id IS DISTINCT FROM OLD.id
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='reporter cannot modify AI or identity fields';
    END IF;

    -- Draft submission locks content; Fix & Resend from needs_info permits reporter edits.
    IF v_old_status = 'draft' AND (
         NEW.title IS DISTINCT FROM OLD.title
         OR NEW.description IS DISTINCT FROM OLD.description
         OR NEW.media_urls IS DISTINCT FROM OLD.media_urls
         OR NEW.location IS DISTINCT FROM OLD.location
         OR NEW.lat IS DISTINCT FROM OLD.lat
         OR NEW.lng IS DISTINCT FROM OLD.lng
         OR NEW.captured_at IS DISTINCT FROM OLD.captured_at
       ) THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='reporter may only submit the existing draft';
    END IF;

    IF v_old_status = 'needs_info' AND v_new_status = 'pending_review' THEN
      NEW.needs_info_at := NULL;
    END IF;
  END IF;

  IF v_new_status IS DISTINCT FROM v_old_status THEN
    INSERT INTO public.audit_log(actor_id, action, detail)
    VALUES (v_actor, 'field_report_status_change', jsonb_build_object(
      'report_id', OLD.id, 'from_status', v_old_status, 'to_status', v_new_status, 'actor_role', v_request_role));
  END IF;
  RETURN NEW;
END
$function$;

-- 5. Idempotent pg_net trigger to invoke ai-process-report on pending_review
CREATE OR REPLACE FUNCTION public.trigger_ai_process_report()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
  v_service_key text;
BEGIN
  IF NEW.status::text <> 'pending_review' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status::text = 'pending_review' THEN
    RETURN NEW;
  END IF;

  -- Skip cleanly if pg_net is not installed (e.g., local test DB without net extension)
  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN NEW;
  END IF;

  -- Resolve Supabase project URL & service role key from Vault (never hardcoded!)
  IF to_regclass('public.api_vault') IS NOT NULL AND to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    SELECT ds.decrypted_secret INTO v_service_key
      FROM vault.decrypted_secrets ds
      JOIN public.api_vault v ON v.key_encrypted = ds.id
     WHERE v.service_name IN ('SUPABASE_SERVICE_ROLE_KEY', 'EDGE_INTERNAL_SECRET')
       AND v.environment = 'prod'
       AND v.is_active = true
     ORDER BY CASE WHEN v.service_name = 'SUPABASE_SERVICE_ROLE_KEY' THEN 0 ELSE 1 END
     LIMIT 1;

    SELECT ds.decrypted_secret INTO v_url
      FROM vault.decrypted_secrets ds
      JOIN public.api_vault v ON v.key_encrypted = ds.id
     WHERE v.service_name = 'SUPABASE_URL'
       AND v.environment = 'prod'
       AND v.is_active = true
     LIMIT 1;
  END IF;

  v_url := coalesce(nullif(btrim(v_url), ''), nullif(current_setting('app.settings.supabase_url', true), ''), 'https://fqqdpngmftoddffvdukn.supabase.co');
  v_url := rtrim(v_url, '/') || '/functions/v1/ai-process-report';

  IF v_service_key IS NULL OR btrim(v_service_key) = '' THEN
    -- Graceful skip: keeps report saved in pending_review even before Vault key is provisioned
    RETURN NEW;
  END IF;

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_key
    ),
    body := jsonb_build_object('report_id', NEW.id),
    timeout_milliseconds := 30000
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Never block reporter submission if async webhook dispatch fails
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.trigger_ai_process_report() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trigger_ai_process_report() TO service_role;

DROP TRIGGER IF EXISTS trg_field_reports_invoke_ai ON public.field_reports;
CREATE TRIGGER trg_field_reports_invoke_ai
  AFTER INSERT OR UPDATE OF status ON public.field_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.trigger_ai_process_report();

-- 6. Fix hardcoded http://localhost:10000 in pg_cron jobs -> https://banglar-voice-api.onrender.com
DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'news-ingest-daytime') THEN
    PERFORM cron.unschedule('news-ingest-daytime');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'news-ingest-overnight') THEN
    PERFORM cron.unschedule('news-ingest-overnight');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'social-dispatch-daytime') THEN
    PERFORM cron.unschedule('social-dispatch-daytime');
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'social-dispatch-overnight') THEN
    PERFORM cron.unschedule('social-dispatch-overnight');
  END IF;

  PERFORM cron.schedule('news-ingest-daytime', '*/15 0-17 * * *', $job$
    SELECT net.http_post(
      url := 'https://banglar-voice-api.onrender.com/api/newsroom/cron-trigger',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((SELECT ds.decrypted_secret FROM vault.decrypted_secrets ds JOIN public.api_vault v ON v.key_encrypted=ds.id WHERE v.service_name='NEWSROOM_INGEST_KEY' AND v.environment='prod' AND v.is_active=true LIMIT 1),'')),
      body := '{}'::jsonb, timeout_milliseconds := 90000
    );
  $job$);

  PERFORM cron.schedule('news-ingest-overnight', '*/15 18-23 * * *', $job$
    SELECT net.http_post(
      url := 'https://banglar-voice-api.onrender.com/api/newsroom/cron-trigger',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((SELECT ds.decrypted_secret FROM vault.decrypted_secrets ds JOIN public.api_vault v ON v.key_encrypted=ds.id WHERE v.service_name='NEWSROOM_INGEST_KEY' AND v.environment='prod' AND v.is_active=true LIMIT 1),'')),
      body := '{}'::jsonb, timeout_milliseconds := 90000
    );
  $job$);

  PERFORM cron.schedule('social-dispatch-daytime', '5-59/15 0-17 * * *', $job$
    SELECT net.http_post(
      url := 'https://banglar-voice-api.onrender.com/api/social/dispatch',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((SELECT ds.decrypted_secret FROM vault.decrypted_secrets ds JOIN public.api_vault v ON v.key_encrypted=ds.id WHERE v.service_name='NEWSROOM_INGEST_KEY' AND v.environment='prod' AND v.is_active=true LIMIT 1),'')),
      body := '{}'::jsonb, timeout_milliseconds := 90000
    );
  $job$);

  PERFORM cron.schedule('social-dispatch-overnight', '5-59/15 18-23 * * *', $job$
    SELECT net.http_post(
      url := 'https://banglar-voice-api.onrender.com/api/social/dispatch',
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((SELECT ds.decrypted_secret FROM vault.decrypted_secrets ds JOIN public.api_vault v ON v.key_encrypted=ds.id WHERE v.service_name='NEWSROOM_INGEST_KEY' AND v.environment='prod' AND v.is_active=true LIMIT 1),'')),
      body := '{}'::jsonb, timeout_milliseconds := 90000
    );
  $job$);
END $$;

-- 7. Free-tier ($0/mo) Telegram Notification Fan-Out for public.notifications
CREATE OR REPLACE FUNCTION public.notification_fanout_tick(p_limit integer DEFAULT 10)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_bot_token text;
  v_chat_id text;
  v_row record;
  v_text text;
  v_sent integer := 0;
BEGIN
  IF to_regclass('public.notifications') IS NULL
     OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN 0;
  END IF;

  IF to_regclass('public.api_vault') IS NOT NULL AND to_regclass('vault.decrypted_secrets') IS NOT NULL THEN
    SELECT ds.decrypted_secret INTO v_bot_token
      FROM vault.decrypted_secrets ds
      JOIN public.api_vault v ON v.key_encrypted = ds.id
     WHERE v.service_name IN ('TELEGRAM_BOT_TOKEN', 'SOCIAL_TELEGRAM_BOT_TOKEN')
       AND v.environment = 'prod' AND v.is_active = true
     LIMIT 1;

    SELECT ds.decrypted_secret INTO v_chat_id
      FROM vault.decrypted_secrets ds
      JOIN public.api_vault v ON v.key_encrypted = ds.id
     WHERE v.service_name IN ('TELEGRAM_ADMIN_CHAT_ID', 'TELEGRAM_CHANNEL_ID', 'SOCIAL_TELEGRAM_CHANNEL_ID')
       AND v.environment = 'prod' AND v.is_active = true
     LIMIT 1;
  END IF;

  IF coalesce(btrim(v_bot_token), '') = '' OR coalesce(btrim(v_chat_id), '') = '' THEN
    RETURN 0;
  END IF;

  FOR v_row IN
    SELECT id, type, payload, user_id
      FROM public.notifications
     WHERE delivered_at IS NULL
       AND type IN ('needs_info', 'ready_for_approval', 'report_status')
     ORDER BY created_at ASC
     LIMIT greatest(1, least(p_limit, 25))
     FOR UPDATE SKIP LOCKED
  LOOP
    v_text := CASE v_row.type
      WHEN 'needs_info' THEN
        '⚠️ রিপোর্ট সংশোধন প্রয়োজন (needs_info)' || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        coalesce(v_row.payload->>'feedback_bn', 'প্রয়োজনীয় তথ্য অনুপস্থিত।')
      WHEN 'ready_for_approval' THEN
        '✅ নতুন রিপোর্ট অনুমোদনের জন্য প্রস্তুত (ready_for_approval)' || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        'AI Score: ' || coalesce(v_row.payload->>'ai_score', 'N/A')
      ELSE
        '📡 রিপোর্ট স্ট্যাটাস আপডেট: ' || coalesce(v_row.payload->>'status', v_row.type) || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        'AI Score: ' || coalesce(v_row.payload->>'ai_score', 'N/A')
    END;

    PERFORM net.http_post(
      url := 'https://api.telegram.org/bot' || btrim(v_bot_token) || '/sendMessage',
      headers := jsonb_build_object('Content-Type', 'application/json'),
      body := jsonb_build_object('chat_id', btrim(v_chat_id), 'text', v_text),
      timeout_milliseconds := 10000
    );

    UPDATE public.notifications
       SET delivered_at = now(),
           delivery_channel = 'telegram'
     WHERE id = v_row.id;

    v_sent := v_sent + 1;
  END LOOP;

  RETURN v_sent;
END;
$$;

REVOKE ALL ON FUNCTION public.notification_fanout_tick(integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.notification_fanout_tick(integer) TO service_role;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'notification-fanout') THEN
    PERFORM cron.unschedule('notification-fanout');
  END IF;
  PERFORM cron.schedule('notification-fanout', '*/2 * * * *', 'SELECT public.notification_fanout_tick(10);');
END $$;

NOTIFY pgrst, 'reload schema';
