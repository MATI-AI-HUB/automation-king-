-- DEPRECATED: Heavy video rendering now runs EXCLUSIVELY on GitHub Actions 7GB RAM runner
-- via .github/workflows/bv-hq-studio-video.yml (5 peak-hour daily BDT broadcasts at 1080p 30fps).
-- Run this SQL once in Supabase SQL Editor to disable legacy 512MB Render video crons
-- and eliminate duplicate uploads / 23505 slot conflicts.

do $do$
begin
  perform cron.unschedule('bv-video-day') where exists (
    select 1 from cron.job where jobname = 'bv-video-day'
  );
  perform cron.unschedule('bv-video-evening') where exists (
    select 1 from cron.job where jobname = 'bv-video-evening'
  );
  perform cron.unschedule('banglar-voice-ingest-14m') where exists (
    select 1 from cron.job where jobname = 'banglar-voice-ingest-14m'
  );
end
$do$;
