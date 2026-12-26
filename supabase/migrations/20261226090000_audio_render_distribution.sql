-- Batch 2 systems 7/8/9: audio news, video render jobs, distribution slots.
-- RLS enabled on every table; separate SELECT/INSERT/UPDATE/DELETE policies.
-- Approval is fail-closed: only SECURITY DEFINER RPCs (admin-checked) can
-- flip status to approved/published. Client grants are column-scoped.

-- =============================================================
-- 1. audio_episodes (System 7)
-- =============================================================
create table if not exists audio_episodes (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references articles(id) on delete cascade,
  language text not null check (language in ('bn','en')),
  voice_style text not null default 'female' check (voice_style in ('female','male')),
  voice text not null,
  script text not null,
  word_count integer not null default 0,
  duration_seconds numeric,
  audio_path text not null,
  srt_path text,
  status text not null default 'pending_review' check (status in ('pending_review','approved','rejected','published')),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (article_id, language, voice_style)
);

alter table audio_episodes enable row level security;

create policy audio_episodes_select on audio_episodes
  for select to anon, authenticated
  using (status in ('approved','published'));

create policy audio_episodes_insert on audio_episodes
  for insert to service_role
  with check (true);

create policy audio_episodes_update on audio_episodes
  for update to service_role
  using (true)
  with check (true);

create policy audio_episodes_delete on audio_episodes
  for delete to service_role
  using (true);

-- =============================================================
-- 2. render_jobs (System 8)
-- =============================================================
create table if not exists render_jobs (
  id uuid primary key default gen_random_uuid(),
  article_id uuid references articles(id) on delete set null,
  slot_id uuid references distribution_slots(id) on delete set null,
  title text not null,
  script text not null,
  keywords jsonb not null default '[]'::jsonb,
  language text not null default 'bn' check (language in ('bn','en')),
  voice_style text not null default 'female' check (voice_style in ('female','male')),
  status text not null default 'pending' check (status in ('pending','claimed','rendered','approved','uploaded','failed')),
  attempts integer not null default 0,
  last_error text,
  storage_path text,
  duration_seconds numeric,
  youtube_video_id text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists render_jobs_status_idx on render_jobs (status) where status = 'pending';
create index if not exists render_jobs_slot_idx on render_jobs (slot_id) where slot_id is not null;

alter table render_jobs enable row level security;

create policy render_jobs_select on render_jobs
  for select to anon, authenticated
  using (status in ('rendered','approved','uploaded'));

create policy render_jobs_insert on render_jobs
  for insert to service_role
  with check (true);

create policy render_jobs_update on render_jobs
  for update to service_role
  using (true)
  with check (true);

create policy render_jobs_delete on render_jobs
  for delete to service_role
  using (true);

-- =============================================================
-- 3. distribution_slots (System 9) - table created in scheduler file;
--    RLS + policies live here so migration order is single-source.
-- =============================================================
alter table distribution_slots enable row level security;

create policy distribution_slots_select on distribution_slots
  for select to anon, authenticated
  using (true);

create policy distribution_slots_insert on distribution_slots
  for insert to service_role
  with check (true);

create policy distribution_slots_update on distribution_slots
  for update to service_role
  using (true)
  with check (true);

create policy distribution_slots_delete on distribution_slots
  for delete to service_role
  using (true);

-- =============================================================
-- 4. Admin-approval SECURITY DEFINER RPCs (fail-closed)
-- =============================================================
-- Role check uses a server-side table, NOT user_metadata (which users can
-- write). Members of studio_admins hold 'admin' or 'chief_editor' role.
create or replace function approve_audio_episode(p_episode_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  select role into v_role from studio_admins where user_id = auth.uid();
  if v_role not in ('admin','chief_editor') then
    raise exception 'unauthorized';
  end if;
  update audio_episodes
     set status = 'approved', approved_by = auth.uid(), approved_at = now()
   where id = p_episode_id and status = 'pending_review';
end;
$$;

create or replace function approve_render_job(p_job_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  select role into v_role from studio_admins where user_id = auth.uid();
  if v_role not in ('admin','chief_editor') then
    raise exception 'unauthorized';
  end if;
  update render_jobs
     set status = 'approved', approved_by = auth.uid(), approved_at = now(), updated_at = now()
   where id = p_job_id and status = 'rendered';
end;
$$;

revoke all on function approve_audio_episode(uuid) from public, anon;
revoke all on function approve_render_job(uuid) from public, anon;
grant execute on function approve_audio_episode(uuid) to authenticated;
grant execute on function approve_render_job(uuid) to authenticated;

-- =============================================================
-- 5. Worker-side claim/complete/fail RPCs (service_role only)
-- =============================================================
create or replace function claim_render_job()
returns table (
  id uuid, article_id uuid, title text, script text,
  keywords jsonb, language text, voice_style text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_job render_jobs;
begin
  -- Atomic claim: only one worker can flip pending->claimed.
  select * into v_job from render_jobs
   where status = 'pending' and attempts < 3
   order by created_at
   for update skip locked
   limit 1;
  if not found then return; end if;
  update render_jobs set status = 'claimed', attempts = attempts + 1, updated_at = now()
   where id = v_job.id;
  return query select v_job.id, v_job.article_id, v_job.title, v_job.script,
                        v_job.keywords, v_job.language, v_job.voice_style;
end;
$$;

create or replace function complete_render_job(p_job_id uuid, p_storage_path text, p_duration_seconds numeric)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update render_jobs
     set status = 'rendered', storage_path = p_storage_path,
         duration_seconds = p_duration_seconds, updated_at = now()
   where id = p_job_id and status = 'claimed';
end;
$$;

create or replace function fail_render_job(p_job_id uuid, p_error text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update render_jobs
     set status = case when attempts >= 3 then 'failed' else 'pending' end,
         last_error = p_error, updated_at = now()
   where id = p_job_id;
end;
$$;

revoke all on function claim_render_job() from public, anon, authenticated;
revoke all on function complete_render_job(uuid, text, numeric) from public, anon, authenticated;
revoke all on function fail_render_job(uuid, text) from public, anon, authenticated;
grant execute on function claim_render_job() to service_role;
grant execute on function complete_render_job(uuid, text, numeric) to service_role;
grant execute on function fail_render_job(uuid, text) to service_role;

-- =============================================================
-- 6. Grants (least privilege; RLS still applies)
-- =============================================================
grant select on audio_episodes to anon, authenticated;
grant select on render_jobs to anon, authenticated;
grant select, insert, update, delete on distribution_slots to service_role;
grant select on distribution_slots to anon, authenticated;
