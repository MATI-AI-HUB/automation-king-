-- Move recurring newsroom jobs from Vercel HTTP routes to Supabase Edge Functions.
-- This is a single transactional cutover; old jobs are removed only as new schedules are installed.
do $$
declare old_name text;
begin
  foreach old_name in array array[
    'news-ingest-daytime','news-ingest-overnight','social-dispatch-daytime','social-dispatch-overnight',
    'social-manager-daily','social-manager-metrics','social-manager-weekly','epaper-daily','youtube-sync-daily'
  ] loop
    if exists (select 1 from cron.job where jobname = old_name) then perform cron.unschedule(old_name); end if;
  end loop;
end $$;
select cron.schedule('ingest-edge-30m','*/30 * * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/ingest',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('social-dispatch-edge-30m','*/30 * * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/social-dispatch',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('social-manager-daily-plan-edge','10 1 * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/social-manager',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{"task":"daily_plan"}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('social-manager-metrics-edge','20 */6 * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/social-manager',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{"task":"metrics"}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('social-manager-weekly-edge','40 1 * * 1',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/social-manager',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{"task":"weekly_strategy"}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('epaper-edge-daily','0 18 * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/cron-epaper',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{}'::jsonb,timeout_milliseconds := 90000);
$job$);
select cron.schedule('youtube-sync-edge-daily','30 18 * * *',$job$
 select net.http_post(url := 'https://fqqdpngmftoddffvdukn.supabase.co/functions/v1/cron-youtube-sync',
 headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || coalesce((select ds.decrypted_secret from vault.decrypted_secrets ds join public.api_vault v on v.key_encrypted=ds.id where v.service_name='NEWSROOM_INGEST_KEY' and v.environment='prod' and v.is_active=true limit 1),'')),
 body := '{}'::jsonb,timeout_milliseconds := 90000);
$job$);
