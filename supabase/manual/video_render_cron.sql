-- Run once, AFTER the renderer is deployed. First add two Vault secrets (Dashboard > Vault):
--   video_renderer_url   e.g. https://bv-video-renderer.onrender.com
--   video_render_secret  same value as RENDER_SECRET on Render
-- Times are UTC: 08,10,12,14,16,18:00 and 19:30,20:30,21:30,22:30 Bangladesh time.
do $do$
declare
  s record;
  cmd text := $cmd$
    select net.http_post(
      url := u.decrypted_secret || '/render',
      headers := jsonb_build_object('x-render-secret', k.decrypted_secret),
      timeout_milliseconds := 90000)
    from vault.decrypted_secrets u, vault.decrypted_secrets k
    where u.name = 'video_renderer_url' and k.name = 'video_render_secret';
  $cmd$;
begin
  for s in select * from (values ('bv-video-day', '0 2,4,6,8,10,12 * * *'),
                                 ('bv-video-evening', '30 13,14,15,16 * * *')) v(name, expr)
  loop
    perform cron.schedule(s.name, s.expr, cmd);
  end loop;
end
$do$;

-- This older job fails on every run (its Vault secret "supabase_url" is missing);
-- "ingest-edge-14m" already does the publishing.
select cron.unschedule('banglar-voice-ingest-14m');
