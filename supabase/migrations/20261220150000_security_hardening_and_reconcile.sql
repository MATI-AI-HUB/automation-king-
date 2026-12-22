DO $$
DECLARE
  fn_sig text;
  backend_fns text[] := ARRAY[
    'public.admin_grant_manual_subscription(uuid, text, timestamp with time zone, text)',
    'public.enforce_field_report_hardening()',
    'public.newsroom_claim_jobs(text, integer)',
    'public.newsroom_finish_job(uuid, boolean, text)',
    'public.newsroom_finish_job(uuid, text, boolean, text)',
    'public.newsroom_publish_article(uuid)',
    'public.newsroom_record_review_decision(uuid, text, text, text, boolean)',
    'public.newsroom_submit_for_verification(uuid)',
    'public.pipeline_health()',
    'public.requeue_failed_news(integer)',
    'public.sync_public_article_preview()'
  ];
BEGIN
  IF to_regprocedure('public.current_bvai_tenant_id()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION public.current_bvai_tenant_id() SET search_path = ''''';
  END IF;
  IF to_regprocedure('studio.current_bvai_tenant_id()') IS NOT NULL THEN
    EXECUTE 'ALTER FUNCTION studio.current_bvai_tenant_id() SET search_path = ''''';
  END IF;
  FOREACH fn_sig IN ARRAY backend_fns LOOP
    IF to_regprocedure(fn_sig) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn_sig);
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn_sig);
    END IF;
  END LOOP;
END $$;
