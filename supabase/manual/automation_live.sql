-- Record of the publishing automation ALREADY APPLIED to production on 26-28 Dec 2026. Do not re-run blindly.
--
-- 1. public.video_slot_tick(), cron "bv-video-tick" (*/3): for each of the 10 Bangladesh-time slots
--    (08,10,12,14,16,18:00, 19:30, 20:30, 21:30, 22:30) wake the renderer and POST /render until a job
--    exists (window 90 minutes, at most 3 failed attempts).
-- 2. public.post_videos_to_telegram(), cron "bv-telegram-videos" (*/5).
-- 3. public.post_articles_to_facebook(), cron "bv-facebook-articles" (*/5): text posts, link in comment.
--    Turn off once the photo cards are confirmed:
--      select cron.alter_job(jobid, active := false) from cron.job where jobname = 'bv-facebook-articles';
--
-- Current definitions (run in the SQL editor to print the exact live code):
select p.proname, pg_get_functiondef(p.oid)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('video_slot_tick', 'post_videos_to_telegram', 'post_articles_to_facebook');
