-- Banglar Voice: Continuous Non-Stop Operations Hardening
-- Strictly $0/month free-tier compatible. Idempotent.
-- Zero changes to video-render/app.py or video-render/hq_studio.py.
--
-- What this migration adds:
--   1. `public.reclaim_stale_ai_agent_runs(integer)`: automatically recovers any AI agent run
--      stuck in status='running' after a crash/timeout into 'retry_scheduled' or 'failed_dlq'.
--   2. Safe idempotent `pg_cron` schedules (guarded by `cron.schedule` existence):
--      - `promote-deferred-video-jobs`: drains `deferred_quota` video jobs back into `queued`
--        once the BDT daily video quota has capacity (never touches public.articles).
--      - `reclaim-stale-ai-agent-runs`: every 10 minutes sweeps jammed `running` agent runs.

-- 1. Reclaim stuck AI agent runs safely using FOR UPDATE SKIP LOCKED
CREATE OR REPLACE FUNCTION public.reclaim_stale_ai_agent_runs(p_stale_minutes integer DEFAULT 10)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cutoff timestamptz := now() - make_interval(mins => greatest(2, least(coalesce(p_stale_minutes, 10), 120)));
  v_reclaimed integer := 0;
  v_max_retries integer := 3;
BEGIN
  IF to_regclass('public.ai_agent_runs') IS NULL THEN
    RETURN 0;
  END IF;

  IF to_regclass('public.ai_agent_config') IS NOT NULL THEN
    SELECT coalesce(max_retry_attempts, 3) INTO v_max_retries
      FROM public.ai_agent_config
     WHERE key = 'default'
     LIMIT 1;
  END IF;

  WITH stale AS (
    SELECT id, attempt_count
      FROM public.ai_agent_runs
     WHERE status = 'running'
       AND updated_at < v_cutoff
     ORDER BY updated_at ASC
     FOR UPDATE SKIP LOCKED
     LIMIT 50
  )
  UPDATE public.ai_agent_runs r
     SET status = CASE WHEN s.attempt_count >= v_max_retries THEN 'failed_dlq' ELSE 'retry_scheduled' END,
         next_retry_at = CASE WHEN s.attempt_count >= v_max_retries THEN NULL ELSE now() + interval '2 minutes' END,
         last_error = coalesce(r.last_error, 'reclaimed_stale_running_state'),
         updated_at = now()
    FROM stale s
   WHERE r.id = s.id;

  GET DIAGNOSTICS v_reclaimed = ROW_COUNT;
  RETURN v_reclaimed;
END;
$$;

REVOKE ALL ON FUNCTION public.reclaim_stale_ai_agent_runs(integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclaim_stale_ai_agent_runs(integer) TO service_role;

-- 2. Idempotent pg_cron scheduling (only when pg_cron extension is active)
DO $$
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RETURN;
  END IF;

  -- Clean up any prior job with the same name so re-running this migration creates zero duplicates
  PERFORM cron.unschedule(jobid)
    FROM cron.job
   WHERE jobname IN ('promote-deferred-video-jobs', 'reclaim-stale-ai-agent-runs');

  -- Drain deferred_quota reporter video jobs when the BDT daily video quota opens (08:15, 12:15, 16:15, 20:15 BDT)
  IF to_regprocedure('public.promote_deferred_video_jobs(integer,integer)') IS NOT NULL THEN
    PERFORM cron.schedule(
      'promote-deferred-video-jobs',
      '15 2,6,10,14 * * *',
      'SELECT public.promote_deferred_video_jobs(5, 5);'
    );
  END IF;

  -- Sweep any AI agent run stuck in 'running' for > 10 minutes
  PERFORM cron.schedule(
    'reclaim-stale-ai-agent-runs',
    '*/10 * * * *',
    'SELECT public.reclaim_stale_ai_agent_runs(10);'
  );
END $$;

NOTIFY pgrst, 'reload schema';
