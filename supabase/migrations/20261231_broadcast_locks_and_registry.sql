-- Banglar Voice HQ Studio — Atomic State Machine, Media Deduplication & Portal Video Links
-- Safe & idempotent migration (PostgreSQL / Supabase).

begin;

-- 1. Broadcast Jobs State Machine
create table if not exists public.broadcast_jobs (
  id uuid primary key default gen_random_uuid(),
  slot_key text not null unique,
  article_id uuid null,
  status text not null default 'queued'
    check (status in ('queued','claimed','rendering','qa_passed','awaiting_approval','published','failed')),
  worker_id text null,
  locked_at timestamptz null,
  youtube_16x9_id text null,
  youtube_9x16_id text null,
  facebook_reel_id text null,
  instagram_media_id text null,
  telegram_message_id text null,
  qa_report jsonb not null default '{}'::jsonb,
  error_log text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_broadcast_jobs_status_updated
  on public.broadcast_jobs (status, updated_at desc);

create index if not exists idx_broadcast_jobs_article
  on public.broadcast_jobs (article_id)
  where article_id is not null;

-- 2. Auto-maintain updated_at
create or replace function public.tg_broadcast_jobs_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_broadcast_jobs_updated_at on public.broadcast_jobs;
create trigger trg_broadcast_jobs_updated_at
  before update on public.broadcast_jobs
  for each row execute function public.tg_broadcast_jobs_set_updated_at();

-- 3. Atomic slot claim RPC (eliminates duplicate 23505 crashes under concurrency)
create or replace function public.claim_broadcast_slot(
  p_slot_key text,
  p_worker_id text
)
returns setof public.broadcast_jobs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.broadcast_jobs%rowtype;
begin
  if coalesce(trim(p_slot_key), '') = '' or coalesce(trim(p_worker_id), '') = '' then
    raise exception 'p_slot_key and p_worker_id are required';
  end if;

  -- First attempt atomic insert or reclaim of queued/failed row
  insert into public.broadcast_jobs (slot_key, status, worker_id, locked_at, error_log)
  values (trim(p_slot_key), 'claimed', trim(p_worker_id), now(), null)
  on conflict (slot_key) do update
    set status = 'claimed',
        worker_id = excluded.worker_id,
        locked_at = now(),
        error_log = null,
        updated_at = now()
  where broadcast_jobs.status in ('queued', 'failed');

  -- Return the row only if we actually hold the lock using FOR UPDATE SKIP LOCKED
  select *
    into v_row
    from public.broadcast_jobs
   where slot_key = trim(p_slot_key)
     and worker_id = trim(p_worker_id)
     and status = 'claimed'
   for update skip locked;

  if found then
    return next v_row;
  end if;
  return;
end;
$$;

-- 4. Media Asset Deduplication Registry
create table if not exists public.media_asset_registry (
  asset_hash text primary key,
  source_url text null,
  article_id uuid null,
  used_in_video_slot text null,
  used_at timestamptz not null default now()
);

create index if not exists idx_media_asset_registry_used_at
  on public.media_asset_registry (used_at desc);

-- Filter out any hashes already used inside lookback window (returns only FRESH hashes)
create or replace function public.filter_fresh_media_assets(
  p_hashes text[],
  p_lookback_days int default 14
)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(h), array[]::text[])
    from unnest(coalesce(p_hashes, array[]::text[])) as h
   where h is not null
     and length(trim(h)) > 0
     and not exists (
       select 1
         from public.media_asset_registry r
        where r.asset_hash = trim(h)
          and r.used_at >= now() - make_interval(days => greatest(1, coalesce(p_lookback_days, 14)))
     );
$$;

-- 5. Optional article linkage columns for public portal VideoObject SEO & embeds
alter table if exists public.articles
  add column if not exists youtube_16x9_id text null,
  add column if not exists youtube_9x16_id text null,
  add column if not exists facebook_reel_id text null;

-- 6. Row-Level Security (public read only for published broadcast_jobs; service_role manages all)
alter table public.broadcast_jobs enable row level security;
alter table public.media_asset_registry enable row level security;

drop policy if exists broadcast_jobs_public_read on public.broadcast_jobs;
create policy broadcast_jobs_public_read
  on public.broadcast_jobs
  for select
  to anon, authenticated
  using (status = 'published');

revoke all on function public.claim_broadcast_slot(text, text) from public;
revoke all on function public.filter_fresh_media_assets(text[], int) from public;
grant execute on function public.claim_broadcast_slot(text, text) to service_role;
grant execute on function public.filter_fresh_media_assets(text[], int) to service_role;

commit;
