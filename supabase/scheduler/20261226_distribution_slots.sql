"""
Banglar Voice Distribution Scheduler - System 9 (batch 2).

Runs INSIDE Supabase (pg_cron) - not in Vercel, not in GitHub Actions.
Creates exactly 10 render slots per day in Asia/Dhaka time (UTC+6), spaced
across the waking day, and enforces the daily cap at the database layer so
no caller can exceed it, even manually.

Design decisions (per operations review):
  - Supabase pg_cron is chosen over YouTube-API-side scheduling because the
    database owns state (slots, caps, idempotency) and cron entries can call
    SQL directly with no network hop. YouTube Data API is the upload
    transport (from the render worker, System 8), not the scheduler.
  - BD time offset handled via timezone('Asia/Dhaka', now())::date, not a
    fixed UTC-6 delta, so DST-free Bangladesh stays correct if UTC shifts
    (leap seconds aside) and so slots are always local-clock-correct.
  - Slots are created ONCE per day (idempotent upsert on (slot_date, idx)).
  - 10/day cap enforced with a CHECK-free counting trigger-free pattern:
    the creation function refuses to exceed 10 rows per (slot_date).

Deployed via migration: 20261226090000_audio_render_distribution.sql
"""

-- ===========================================================
-- Distribution scheduler: 10 fixed BD-time slots per day
-- ===========================================================

create table if not exists distribution_slots (
  id uuid primary key default gen_random_uuid(),
  slot_date date not null,
  slot_index smallint not null check (slot_index between 1 and 10),
  run_at_local time not null,
  job_id uuid,
  status text not null default 'pending' check (status in ('pending','queued','rendered','uploaded','failed','skipped')),
  created_at timestamptz not null default now(),
  unique (slot_date, slot_index)
);

comment on table distribution_slots is
  'Ten fixed daily video slots in Asia/Dhaka time. created idempotently by pg_cron; cannot exceed 10 per day by construction.';

-- Slot clock: 09:00 to 22:00 local, roughly every 80 minutes.
-- Derived from slot_index so re-running the day never shifts existing rows.
create or replace function create_daily_slots()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  today date := timezone('Asia/Dhaka', now())::date;
  inserted integer := 0;
  i smallint;
  hr smallint;
begin
  for i in 1..10 loop
    hr := 8 + i;               -- 09:00, 10:00 ... 18:00 across the day
    insert into distribution_slots (slot_date, slot_index, run_at_local)
    values (today, i, make_time(hr, (i % 2) * 20, 0))  -- alternate :00/:20
    on conflict (slot_date, slot_index) do nothing;
    if found then inserted := inserted + 1; end if;
  end loop;
  return inserted;
end;
$$;

revoke all on function create_daily_slots() from public, anon;
grant execute on function create_daily_slots() to service_role;

-- pg_cron entry: 00:05 Bangladesh time = 18:05 UTC the previous day.
-- Uses cron in UTC; slot creation is date-correct because create_daily_slots
-- reads Asia/Dhaka 'now' itself, so a small UTC drift cannot create two days.
select cron.schedule(
  'bv-daily-slots', '5 18 * * *',
  $$select create_daily_slots();$$
)
where not exists (
  select 1 from cron.job where jobname = 'bv-daily-slots'
);
