-- Banglar Voice: Picture Article Storage, Reporter Video Queue, Breaking Live Updates,
-- and Autonomous AI Agent Orchestration + Circuit Breakers.
-- Strictly $0/month free-tier compatible. Idempotent. Zero changes to video-render/app.py or hq_studio.py.
--
-- What this migration adds:
--   1. Public storage bucket `banglar-voice-media` for approved cover photos & editorial cards
--      (keeping `field-media` strictly PRIVATE for raw/unverified reporter uploads).
--   2. Video news ingestion, breaking live-update threading (`is_breaking`, `parent_ref`, `update_seq`),
--      `public_media_url`, and AI agent decision columns on `public.field_reports` and `public.articles`.
--   3. Idempotent AI Agent layer tables:
--      - `public.ai_agent_config` (autonomy tier: `assisted_hitl` default vs `policy_fast_track`)
--      - `public.ai_agent_runs` (idempotency_key unique, retry/backoff, DLQ, audit trail)
--      - `public.channel_circuit_breakers` (`facebook`, `telegram`, `supabase`, `video_queue`)
--   4. SECURITY DEFINER RPCs: `is_channel_allowed(text)` and `record_channel_outcome(text, boolean, text)`.
--   5. Upgrades `public.notification_fanout_tick()` to prioritize `is_breaking` live updates and honor
--      the `telegram` circuit breaker.

-- 1. Ensure public bucket `banglar-voice-media` exists (field-media stays PRIVATE!)
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'banglar-voice-media',
      'banglar-voice-media',
      true,
      10485760, -- 10 MB public image / editorial card cap
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
      public             = true,
      file_size_limit    = greatest(storage.buckets.file_size_limit, excluded.file_size_limit),
      allowed_mime_types = excluded.allowed_mime_types;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS "public read banglar-voice-media" ON storage.objects;
    CREATE POLICY "public read banglar-voice-media"
      ON storage.objects FOR SELECT
      TO anon, authenticated
      USING (bucket_id = 'banglar-voice-media');

    DROP POLICY IF EXISTS "editorial write banglar-voice-media" ON storage.objects;
    CREATE POLICY "editorial write banglar-voice-media"
      ON storage.objects FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'banglar-voice-media'
        AND public.current_app_role() IN ('desk_editor', 'chief_editor', 'admin')
      );
  END IF;
END $$;

-- 2. Extend public.field_reports for video ingestion, breaking updates & AI agent telemetry
ALTER TABLE IF EXISTS public.field_reports
  ADD COLUMN IF NOT EXISTS is_breaking boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS parent_ref text,
  ADD COLUMN IF NOT EXISTS update_seq integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
  ADD COLUMN IF NOT EXISTS video_storage_path text,
  ADD COLUMN IF NOT EXISTS video_url text,
  ADD COLUMN IF NOT EXISTS video_duration_sec integer,
  ADD COLUMN IF NOT EXISTS video_mime_type text,
  ADD COLUMN IF NOT EXISTS video_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS public_media_url text,
  ADD COLUMN IF NOT EXISTS agent_autonomy_tier text NOT NULL DEFAULT 'assisted_hitl',
  ADD COLUMN IF NOT EXISTS agent_decision_json jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF to_regclass('public.field_reports') IS NOT NULL THEN
    ALTER TABLE public.field_reports
      DROP CONSTRAINT IF EXISTS field_reports_media_kind_check;
    ALTER TABLE public.field_reports
      ADD CONSTRAINT field_reports_media_kind_check
      CHECK (media_kind IN ('image', 'video', 'mixed'));

    ALTER TABLE public.field_reports
      DROP CONSTRAINT IF EXISTS field_reports_update_seq_check;
    ALTER TABLE public.field_reports
      ADD CONSTRAINT field_reports_update_seq_check
      CHECK (update_seq >= 1);

    CREATE INDEX IF NOT EXISTS idx_field_reports_breaking_queue
      ON public.field_reports (is_breaking DESC, created_at DESC)
      WHERE status::text IN ('pending_review', 'ready_for_approval');

    CREATE INDEX IF NOT EXISTS idx_field_reports_parent_ref
      ON public.field_reports (parent_ref, update_seq DESC)
      WHERE parent_ref IS NOT NULL AND parent_ref <> '';
  END IF;
END $$;

-- 3. Extend public.articles for live update threading & reporter video metadata
DO $$
BEGIN
  IF to_regclass('public.articles') IS NOT NULL THEN
    ALTER TABLE public.articles
      ADD COLUMN IF NOT EXISTS media_kind text NOT NULL DEFAULT 'image',
      ADD COLUMN IF NOT EXISTS video_url text,
      ADD COLUMN IF NOT EXISTS parent_ref text,
      ADD COLUMN IF NOT EXISTS update_seq integer NOT NULL DEFAULT 1,
      ADD COLUMN IF NOT EXISTS breaking_verified_at timestamptz;

    CREATE INDEX IF NOT EXISTS idx_articles_parent_ref_seq
      ON public.articles (parent_ref, update_seq DESC)
      WHERE parent_ref IS NOT NULL AND parent_ref <> '';
  END IF;
END $$;

-- 4. Autonomous AI Newsroom Agent Configuration (defaults strictly to assisted_hitl!)
CREATE TABLE IF NOT EXISTS public.ai_agent_config (
  key text PRIMARY KEY,
  autonomy_tier text NOT NULL DEFAULT 'assisted_hitl'
    CHECK (autonomy_tier IN ('assisted_hitl', 'policy_fast_track')),
  fast_track_min_score integer NOT NULL DEFAULT 92
    CHECK (fast_track_min_score BETWEEN 80 AND 100),
  max_retry_attempts integer NOT NULL DEFAULT 3
    CHECK (max_retry_attempts BETWEEN 1 AND 5),
  updated_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.ai_agent_config (key, autonomy_tier, fast_track_min_score, max_retry_attempts, updated_by)
VALUES ('default', 'assisted_hitl', 92, 3, 'migration')
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.ai_agent_config ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "editorial read ai_agent_config" ON public.ai_agent_config;
CREATE POLICY "editorial read ai_agent_config"
  ON public.ai_agent_config FOR SELECT
  TO authenticated
  USING (public.current_app_role() IN ('desk_editor', 'chief_editor', 'admin'));
GRANT ALL ON public.ai_agent_config TO service_role;
GRANT SELECT ON public.ai_agent_config TO authenticated;

-- 5. Idempotent AI Agent Runs Ledger (with retry/backoff & dead-letter status)
CREATE TABLE IF NOT EXISTS public.ai_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key text NOT NULL UNIQUE,
  report_id uuid REFERENCES public.field_reports(id) ON DELETE SET NULL,
  article_id uuid REFERENCES public.articles(id) ON DELETE SET NULL,
  trigger_source text NOT NULL DEFAULT 'pg_net',
  autonomy_tier text NOT NULL DEFAULT 'assisted_hitl'
    CHECK (autonomy_tier IN ('assisted_hitl', 'policy_fast_track')),
  decision text NOT NULL DEFAULT 'pending',
  channels_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'retry_scheduled', 'failed_dlq', 'skipped_duplicate')),
  attempt_count integer NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  next_retry_at timestamptz,
  last_error text,
  duration_ms integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_report
  ON public.ai_agent_runs (report_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_agent_runs_retry
  ON public.ai_agent_runs (status, next_retry_at ASC)
  WHERE status = 'retry_scheduled';

ALTER TABLE public.ai_agent_runs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "editorial read ai_agent_runs" ON public.ai_agent_runs;
CREATE POLICY "editorial read ai_agent_runs"
  ON public.ai_agent_runs FOR SELECT
  TO authenticated
  USING (public.current_app_role() IN ('desk_editor', 'chief_editor', 'admin'));
GRANT ALL ON public.ai_agent_runs TO service_role;
GRANT SELECT ON public.ai_agent_runs TO authenticated;

-- 6. Persistent Circuit Breakers for FB / Telegram / Supabase / Video Queue
CREATE TABLE IF NOT EXISTS public.channel_circuit_breakers (
  channel text PRIMARY KEY
    CHECK (channel IN ('facebook', 'telegram', 'supabase', 'video_queue')),
  state text NOT NULL DEFAULT 'closed'
    CHECK (state IN ('closed', 'open', 'half_open')),
  failure_count integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
  failure_threshold integer NOT NULL DEFAULT 3 CHECK (failure_threshold >= 1),
  cooldown_seconds integer NOT NULL DEFAULT 300 CHECK (cooldown_seconds >= 30),
  opened_until timestamptz,
  last_error text,
  last_failure_at timestamptz,
  last_success_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.channel_circuit_breakers (channel, state, failure_threshold, cooldown_seconds)
VALUES
  ('facebook', 'closed', 3, 900),
  ('telegram', 'closed', 3, 300),
  ('supabase', 'closed', 5, 120),
  ('video_queue', 'closed', 3, 300)
ON CONFLICT (channel) DO NOTHING;

ALTER TABLE public.channel_circuit_breakers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "editorial read channel_circuit_breakers" ON public.channel_circuit_breakers;
CREATE POLICY "editorial read channel_circuit_breakers"
  ON public.channel_circuit_breakers FOR SELECT
  TO authenticated
  USING (public.current_app_role() IN ('desk_editor', 'chief_editor', 'admin'));
GRANT ALL ON public.channel_circuit_breakers TO service_role;
GRANT SELECT ON public.channel_circuit_breakers TO authenticated;

-- 7. Circuit breaker RPC helpers (service_role only)
CREATE OR REPLACE FUNCTION public.is_channel_allowed(p_channel text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.channel_circuit_breakers%ROWTYPE;
BEGIN
  SELECT * INTO v_row
    FROM public.channel_circuit_breakers
   WHERE channel = p_channel;

  IF NOT FOUND THEN
    RETURN true;
  END IF;

  IF v_row.state = 'closed' THEN
    RETURN true;
  END IF;

  IF v_row.state = 'open' AND v_row.opened_until IS NOT NULL AND now() >= v_row.opened_until THEN
    UPDATE public.channel_circuit_breakers
       SET state = 'half_open', updated_at = now()
     WHERE channel = p_channel;
    RETURN true;
  END IF;

  IF v_row.state = 'half_open' THEN
    RETURN true;
  END IF;

  RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_channel_outcome(
  p_channel text,
  p_ok boolean,
  p_error text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.channel_circuit_breakers%ROWTYPE;
  v_failures integer;
BEGIN
  SELECT * INTO v_row
    FROM public.channel_circuit_breakers
   WHERE channel = p_channel
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF p_ok THEN
    UPDATE public.channel_circuit_breakers
       SET state = 'closed',
           failure_count = 0,
           opened_until = NULL,
           last_success_at = now(),
           updated_at = now()
     WHERE channel = p_channel;
    RETURN;
  END IF;

  v_failures := v_row.failure_count + 1;
  IF v_failures >= v_row.failure_threshold THEN
    UPDATE public.channel_circuit_breakers
       SET state = 'open',
           failure_count = v_failures,
           opened_until = now() + make_interval(secs => v_row.cooldown_seconds),
           last_error = left(coalesce(p_error, 'unknown_error'), 500),
           last_failure_at = now(),
           updated_at = now()
     WHERE channel = p_channel;
  ELSE
    UPDATE public.channel_circuit_breakers
       SET failure_count = v_failures,
           last_error = left(coalesce(p_error, 'unknown_error'), 500),
           last_failure_at = now(),
           updated_at = now()
     WHERE channel = p_channel;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.is_channel_allowed(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_channel_allowed(text) TO service_role;
REVOKE ALL ON FUNCTION public.record_channel_outcome(text, boolean, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_channel_outcome(text, boolean, text) TO service_role;

-- 8. Upgrade notification_fanout_tick() to prioritize Breaking News + honor Telegram circuit breaker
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
  v_is_breaking boolean;
  v_seq text;
BEGIN
  IF to_regclass('public.notifications') IS NULL
     OR to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN 0;
  END IF;

  -- Circuit breaker check for Telegram channel
  IF to_regprocedure('public.is_channel_allowed(text)') IS NOT NULL
     AND NOT public.is_channel_allowed('telegram') THEN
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
       AND type IN ('breaking', 'needs_info', 'ready_for_approval', 'report_status')
     ORDER BY (coalesce(payload->>'is_breaking', 'false') = 'true' OR type = 'breaking') DESC,
              created_at ASC
     LIMIT greatest(1, least(p_limit, 25))
     FOR UPDATE SKIP LOCKED
  LOOP
    v_is_breaking := coalesce(v_row.payload->>'is_breaking', 'false') = 'true' OR v_row.type = 'breaking';
    v_seq := coalesce(v_row.payload->>'update_seq', '1');

    v_text := CASE
      WHEN v_row.type = 'needs_info' THEN
        '⚠️ রিপোর্ট সংশোধন প্রয়োজন (needs_info)' || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        coalesce(v_row.payload->>'feedback_bn', 'প্রয়োজনীয় তথ্য অনুপস্থিত।')
      WHEN v_is_breaking THEN
        '🔴 ব্রেকিং নিউজ (আপডেট #' || v_seq || ') — দ্রুত HITL অনুমোদন প্রয়োজন!' || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        CASE WHEN coalesce(v_row.payload->>'parent_ref', '') <> '' THEN 'Thread: ' || (v_row.payload->>'parent_ref') || E'\n' ELSE '' END ||
        'AI Score: ' || coalesce(v_row.payload->>'ai_score', 'N/A')
      WHEN v_row.type = 'ready_for_approval' THEN
        '✅ নতুন রিপোর্ট অনুমোদনের জন্য প্রস্তুত (ready_for_approval)' || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        'AI Score: ' || coalesce(v_row.payload->>'ai_score', 'N/A')
      ELSE
        '📡 রিপোর্ট স্ট্যাটাস আপডেট: ' || coalesce(v_row.payload->>'status', v_row.type) || E'\n' ||
        'Report ID: ' || coalesce(v_row.payload->>'field_report_id', '') || E'\n' ||
        'AI Score: ' || coalesce(v_row.payload->>'ai_score', 'N/A')
    END;

    BEGIN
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

      IF to_regprocedure('public.record_channel_outcome(text,boolean,text)') IS NOT NULL THEN
        PERFORM public.record_channel_outcome('telegram', true, NULL);
      END IF;
      v_sent := v_sent + 1;
    EXCEPTION WHEN OTHERS THEN
      IF to_regprocedure('public.record_channel_outcome(text,boolean,text)') IS NOT NULL THEN
        PERFORM public.record_channel_outcome('telegram', false, SQLERRM);
      END IF;
    END;
  END LOOP;

  RETURN v_sent;
END;
$$;

-- 9. Update trigger_ai_process_report() to pass deterministic idempotency_key
CREATE OR REPLACE FUNCTION public.trigger_ai_process_report()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
  v_service_key text;
  v_idem_key text;
BEGIN
  IF NEW.status::text <> 'pending_review' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status::text = 'pending_review' THEN
    RETURN NEW;
  END IF;

  IF to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') IS NULL THEN
    RETURN NEW;
  END IF;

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
    RETURN NEW;
  END IF;

  v_idem_key := format('ai:%s:%s:%s', NEW.id, coalesce(NEW.update_seq, 1), coalesce(extract(epoch from NEW.updated_at)::bigint, 0));

  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_key
    ),
    body := jsonb_build_object(
      'report_id', NEW.id,
      'idempotency_key', v_idem_key,
      'is_breaking', coalesce(NEW.is_breaking, false),
      'update_seq', coalesce(NEW.update_seq, 1),
      'parent_ref', NEW.parent_ref
    ),
    timeout_milliseconds := CASE WHEN coalesce(NEW.is_breaking, false) THEN 15000 ELSE 30000 END
  );

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
