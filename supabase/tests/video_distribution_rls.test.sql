-- SQL integration tests for video_distribution_jobs.
-- Run only against a disposable local/preview database with the migration applied:
--   supabase test db
-- Transactional fixtures are rolled back at the end.
begin;

do $assert_contract$
begin
  if to_regclass('public.video_distribution_jobs') is null then
    raise exception 'test requires video_distribution_queue migration';
  end if;
  if (select count(*) from pg_policies
      where schemaname='public' and tablename='video_distribution_jobs') <> 0 then
    raise exception 'video_distribution_jobs must have no client RLS policies';
  end if;
  if has_table_privilege('anon', 'public.video_distribution_jobs', 'SELECT')
     or has_table_privilege('authenticated', 'public.video_distribution_jobs', 'SELECT')
     or has_table_privilege('anon', 'public.video_distribution_jobs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.video_distribution_jobs', 'UPDATE') then
    raise exception 'anon/authenticated unexpectedly have direct queue table access';
  end if;
  if not has_table_privilege('service_role', 'public.video_distribution_jobs', 'SELECT')
     or has_table_privilege('service_role', 'public.video_distribution_jobs', 'INSERT')
     or has_table_privilege('service_role', 'public.video_distribution_jobs', 'UPDATE')
     or has_table_privilege('service_role', 'public.video_distribution_jobs', 'DELETE') then
    raise exception 'service_role must read directly but mutate only through RPCs';
  end if;
  if has_function_privilege('anon', 'public.enqueue_video_distribution(uuid,text[],jsonb)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.enqueue_video_distribution(uuid,text[],jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.claim_video_distribution_jobs(text,integer,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.claim_video_distribution_jobs(text,integer,integer)', 'EXECUTE')
     or has_function_privilege('anon', 'public.fail_video_distribution_job(uuid,text,jsonb,integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.complete_video_distribution_job(uuid,text,text,text,jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.heartbeat_video_distribution_job(uuid,text,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.fail_video_distribution_job(uuid,text,jsonb,integer)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.complete_video_distribution_job(uuid,text,text,text,jsonb)', 'EXECUTE')
     or not has_function_privilege('service_role', 'public.heartbeat_video_distribution_job(uuid,text,integer)', 'EXECUTE') then
    raise exception 'RPC execute grants do not match the least-privilege contract';
  end if;
end;
$assert_contract$;

create temporary table _video_distribution_fixture (
  user_id uuid not null,
  video_id uuid not null,
  job_id uuid not null
) on commit drop;

insert into _video_distribution_fixture
values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid());

-- Create a throwaway identity; the existing auth trigger creates its profile.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated',
       'video-distribution-' || user_id::text || '@example.invalid',
       '', clock_timestamp(), '{}'::jsonb, '{}'::jsonb,
       clock_timestamp(), clock_timestamp()
from _video_distribution_fixture;

update public.profiles
set role = 'desk_editor'::public.app_role
where id = (select user_id from _video_distribution_fixture);

insert into public.videos (id, title_bn)
select video_id, 'ভিডিও বিতরণ queue integration test'
from _video_distribution_fixture;

insert into public.video_generation_jobs (id, video_id, title, status)
select job_id, video_id, 'ভিডিও বিতরণ approval test', 'needs_review'
from _video_distribution_fixture;

-- Store fixture identifiers in transaction-local GUCs so SET ROLE tests do not
-- depend on privileges for the postgres-owned temporary fixture table.
select set_config('test.video_distribution.user_id',
  (select user_id::text from _video_distribution_fixture), true);
select set_config('test.video_distribution.video_id',
  (select video_id::text from _video_distribution_fixture), true);
select set_config('test.video_distribution.job_id',
  (select job_id::text from _video_distribution_fixture), true);
select set_config('request.jwt.claim.sub',
  (select user_id::text from _video_distribution_fixture), true);
select set_config('app.video_distribution_v1', 'false', true);

-- Flag OFF: authenticated enqueue is blocked.
set local role authenticated;
do $enqueue_off$
declare
  v_failed boolean := false;
begin
  begin
    perform public.enqueue_video_distribution(
      current_setting('test.video_distribution.video_id')::uuid,
      array['facebook']::text[],
      '{}'::jsonb
    );
  exception when sqlstate '55000' then
    v_failed := sqlerrm = 'video_distribution_disabled';
  end;
  if not v_failed then raise exception 'feature OFF did not block enqueue'; end if;
end;
$enqueue_off$;
reset role;

-- Flag OFF: service worker claim is blocked as well.
set local role service_role;
do $claim_off$
declare
  v_failed boolean := false;
begin
  begin
    perform * from public.claim_video_distribution_jobs('test-worker-off', 1, 60);
  exception when sqlstate '55000' then
    v_failed := sqlerrm = 'video_distribution_disabled';
  end;
  if not v_failed then raise exception 'feature OFF did not block claim'; end if;
end;
$claim_off$;
reset role;

select set_config('app.video_distribution_v1', 'true', true);

-- The actual approval RPC moves needs_review -> publishing. Enqueue before
-- approval must fail; after approval it creates one row per platform.
set local role authenticated;
do $approval_gate$
declare
  v_failed boolean := false;
begin
  begin
    perform public.enqueue_video_distribution(
      current_setting('test.video_distribution.video_id')::uuid,
      array['facebook','youtube']::text[],
      '{}'::jsonb
    );
  exception when sqlstate '42501' then
    v_failed := sqlerrm = 'video_not_approved';
  end;
  if not v_failed then raise exception 'unapproved video was enqueued'; end if;

  perform public.approve_video_generation(
    current_setting('test.video_distribution.job_id')::uuid
  );

  if public.enqueue_video_distribution(
       current_setting('test.video_distribution.video_id')::uuid,
       array['facebook','youtube']::text[],
       '{}'::jsonb
     ) <> 2 then
    raise exception 'first enqueue should create two platform rows';
  end if;

  if public.enqueue_video_distribution(
       current_setting('test.video_distribution.video_id')::uuid,
       array['facebook','youtube']::text[],
       '{}'::jsonb
     ) <> 0 then
    raise exception 'second enqueue should be idempotent';
  end if;
end;
$approval_gate$;
reset role;

do $queue_rows$
begin
  if (select count(*) from public.video_distribution_jobs
      where video_id=current_setting('test.video_distribution.video_id')::uuid) <> 2 then
    raise exception 'expected exactly two unique distribution rows';
  end if;
end;
$queue_rows$;

-- Set test retry budget as the migration/test owner; worker role is read-only
-- on the table and can mutate only through its granted RPCs.
update public.video_distribution_jobs
set max_attempts = 2
where video_id=current_setting('test.video_distribution.video_id')::uuid;

-- Simulate worker RPC calls. Claim A and B should receive distinct rows.
set local role service_role;
do $worker_flow$
declare
  v_first public.video_distribution_jobs%rowtype;
  v_second public.video_distribution_jobs%rowtype;
  v_retry public.video_distribution_jobs%rowtype;
  v_claim_count integer;
  v_before timestamptz;
  v_after timestamptz;
  v_status text;
begin
  select * into v_first
  from public.claim_video_distribution_jobs('worker-alpha', 1, 120);
  if v_first.id is null or v_first.status <> 'processing' or v_first.attempt_count <> 1 then
    raise exception 'first atomic claim failed';
  end if;

  select count(*) into v_claim_count
  from public.claim_video_distribution_jobs('worker-beta', 1, 120);
  if v_claim_count <> 1 then
    raise exception 'second worker should claim the other platform row';
  end if;

  select * into v_second
  from public.video_distribution_jobs
  where video_id=current_setting('test.video_distribution.video_id')::uuid
    and claimed_by='worker-beta' and status='processing'
  limit 1;
  if v_second.id is null or v_second.id=v_first.id then
    raise exception 'workers did not receive distinct claims';
  end if;

  select lock_expires_at into v_before
  from public.video_distribution_jobs where id=v_first.id;

  begin
    perform public.complete_video_distribution_job(
      v_first.id, 'wrong-worker', 'wrong-provider-id', 'processed', '{}'::jsonb
    );
    raise exception 'wrong worker completion unexpectedly succeeded';
  exception when sqlstate '42501' then
    null;
  end;

  if public.heartbeat_video_distribution_job(v_first.id, 'wrong-worker', 120) then
    raise exception 'wrong worker heartbeat unexpectedly succeeded';
  end if;

  select lock_expires_at into v_after
  from public.video_distribution_jobs where id=v_first.id;
  if v_before is distinct from v_after then
    raise exception 'wrong worker heartbeat changed the lease';
  end if;

  if not public.heartbeat_video_distribution_job(v_first.id, 'worker-alpha', 120) then
    raise exception 'owner heartbeat failed';
  end if;

  perform public.complete_video_distribution_job(
    v_first.id, 'worker-alpha', 'provider-test-123', 'processed',
    '{"permalink":"https://example.invalid/test"}'::jsonb
  );

  v_status := public.fail_video_distribution_job(
    v_second.id, 'worker-beta',
    '{"code":"TEST_RETRY","message":"first simulated failure"}'::jsonb,
    1
  );
  if v_status <> 'retrying' then raise exception 'first failure should retry'; end if;

  perform pg_catalog.pg_sleep(1.1);

  select * into v_retry
  from public.claim_video_distribution_jobs('worker-gamma', 1, 120);
  if v_retry.id <> v_second.id or v_retry.attempt_count <> 2 then
    raise exception 'retry claim failed';
  end if;

  v_status := public.fail_video_distribution_job(
    v_retry.id, 'worker-gamma',
    '{"code":"TEST_EXHAUSTED","message":"final simulated failure"}'::jsonb,
    1
  );
  if v_status <> 'dead_letter' then
    raise exception 'max_attempts did not move job to dead_letter';
  end if;

  if exists (
    select 1 from public.video_distribution_jobs
    where id=v_first.id and status <> 'succeeded'
  ) then raise exception 'completion did not persist succeeded state'; end if;

  if exists (
    select 1 from public.video_distribution_jobs
    where id=v_second.id and status <> 'dead_letter'
  ) then raise exception 'dead-letter state did not persist'; end if;
end;
$worker_flow$;
reset role;

do $legacy_isolation$
begin
  if to_regclass('public.social_posts') is null then
    raise exception 'legacy social_posts table unexpectedly missing';
  end if;
end;
$legacy_isolation$;

rollback;
