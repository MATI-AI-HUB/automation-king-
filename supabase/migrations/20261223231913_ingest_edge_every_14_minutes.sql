-- Reconcile the live newsroom schedule to the canonical 14-minute cadence.
-- Supabase pg_cron is the sole article-ingestion scheduler.
-- GitHub Actions and Render must not run article ingestion or publication.

DO $$
DECLARE
  v_existing_new_job bigint;
  v_legacy_job bigint;
BEGIN
  SELECT jobid INTO v_existing_new_job
  FROM cron.job
  WHERE jobname = 'ingest-edge-14m'
  LIMIT 1;

  IF v_existing_new_job IS NOT NULL THEN
    PERFORM cron.unschedule(v_existing_new_job);
  END IF;

  PERFORM cron.schedule(
    'ingest-edge-14m',
    '*/14 * * * *',
    $job$
      SELECT net.http_post(
        url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/ingest',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || coalesce((
            SELECT ds.decrypted_secret
            FROM vault.decrypted_secrets ds
            JOIN public.api_vault v ON v.key_encrypted = ds.id
            WHERE v.service_name = 'NEWSROOM_INGEST_KEY'
              AND v.environment = 'prod'
              AND v.is_active = true
            LIMIT 1
          ), '')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 90000
      );
    $job$
  );

  SELECT jobid INTO v_legacy_job
  FROM cron.job
  WHERE jobname = 'ingest-edge-30m'
  LIMIT 1;

  IF v_legacy_job IS NOT NULL THEN
    PERFORM cron.unschedule(v_legacy_job);
  END IF;
END $$;
