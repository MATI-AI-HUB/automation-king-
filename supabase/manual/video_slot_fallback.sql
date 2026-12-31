-- Idempotent replacement for public.video_slot_tick().
-- Fixes the live conflict where video_slot_tick only checked claimed_by = 'bv-renderer'
-- and therefore ignored GitHub Actions runs (claimed_by = 'github-actions'), triggering
-- duplicate Render fallback videos 30 minutes later.
--
-- Keeps Render strictly as a 30-minute delayed fallback:
--   - Window: now() - 90 minutes .. now() - 30 minutes (BDT peak slots)
--   - Skips if ANY worker (github-actions, bv-renderer, etc.) already claimed/rendered/published the slot
--   - Gives up after 3 failed attempts across all workers

CREATE OR REPLACE FUNCTION public.video_slot_tick(p_slot timestamp with time zone DEFAULT NULL::timestamp with time zone)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  url text;
  secret text;
  slot timestamptz := p_slot;
  slot_idx integer;
  day date := (now() at time zone 'Asia/Dhaka')::date;
begin
  if slot is null then
    select ((day + s.t)::timestamp at time zone 'Asia/Dhaka'), s.idx
      into slot, slot_idx
      from unnest(array['08:00','10:00','12:00','14:00','16:00','18:00','19:30','20:30','21:30','22:30']::time[])
           with ordinality as s(t, idx)
     where ((day + s.t)::timestamp at time zone 'Asia/Dhaka')
           between now() - interval '90 minutes' and now() - interval '30 minutes'
     order by s.t desc
     limit 1;
  end if;
  if slot is null then return 'no slot due'; end if;

  -- Check ANY worker (GitHub Actions OR Render fallback) in video_generation_jobs.
  if exists (
    select 1 from public.video_generation_jobs
     where created_at >= slot - interval '1 minute'
       and status <> 'failed'
  ) then
    return 'already made';
  end if;

  -- Check slot lock table if migration 20261230000000 has been applied.
  if slot_idx is not null and exists (
    select 1 from public.video_slot_locks
     where slot_date_bdt = day
       and slot_index = slot_idx
       and status in ('claimed', 'rendering', 'published')
       and updated_at >= now() - interval '45 minutes'
  ) then
    return 'slot locked';
  end if;

  -- Check public.videos directly in case a video was published by another owner.
  if slot_idx is not null and exists (
    select 1 from public.videos
     where slot_date_bdt = day
       and slot_index = slot_idx
       and status = 'published'
  ) then
    return 'already published';
  end if;

  if (
    select count(*) from public.video_generation_jobs
     where created_at >= slot - interval '1 minute'
       and status = 'failed'
  ) >= 3 then
    return 'gave up after 3 failures';
  end if;

  select decrypted_secret into url from vault.decrypted_secrets where name = 'video_renderer_url';
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'video_render_secret';
  if url is null or secret is null then return 'not configured'; end if;

  perform net.http_get(url := url || '/health', timeout_milliseconds := 90000);
  perform net.http_post(
    url := url || '/render',
    headers := jsonb_build_object('x-render-secret', secret),
    timeout_milliseconds := 90000
  );
  return 'triggered';
end $function$;
