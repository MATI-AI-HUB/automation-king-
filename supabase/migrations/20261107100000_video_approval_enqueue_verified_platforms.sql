-- Atomically complete editorial video approval and enqueue only verified platforms.
begin;

create or replace function public.approve_video_generation(p_job uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role public.app_role;
  v_video_id uuid;
  v_caption text;
  v_render_path text;
  v_platforms text[];
begin
  if auth.uid() is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  v_role := public.current_app_role();
  if v_role is null or v_role not in (
    'desk_editor'::public.app_role,
    'chief_editor'::public.app_role,
    'admin'::public.app_role
  ) then
    raise exception 'editorial role required' using errcode = '42501';
  end if;

  select j.video_id, j.caption_bn, j.render_path
    into v_video_id, v_caption, v_render_path
  from public.video_generation_jobs j
  where j.id = p_job
    and j.status = 'needs_review'
    and j.video_id is not null
  for update;

  if not found then
    raise exception 'job not found, not reviewable, or video is not linked';
  end if;

  if v_render_path is null or pg_catalog.length(pg_catalog.btrim(v_render_path)) = 0
     or not exists (
       select 1
       from public.video_generation_assets a
       where a.job_id = p_job
         and a.kind = 'render'
         and coalesce(nullif(a.metadata->>'path',''), a.external_id) = v_render_path
         and coalesce(a.metadata->>'bucket','reels') = 'reels'
         and coalesce(a.metadata->>'sha256','') ~ '^[a-f0-9]{64}$'
     ) then
    raise exception 'verified_render_asset_required' using errcode = '23514';
  end if;

  update public.videos
     set status = 'published',
         published_at = coalesce(published_at, pg_catalog.now()),
         updated_at = pg_catalog.now()
   where id = v_video_id
     and status in ('draft', 'published');

  if not found then
    raise exception 'video_status_not_publishable' using errcode = '23514';
  end if;

  update public.video_generation_jobs
     set status = 'publishing',
         next_attempt_at = pg_catalog.now()
   where id = p_job
     and status = 'needs_review';

  if not found then
    raise exception 'video_approval_transition_conflict' using errcode = '40001';
  end if;

  -- Queue only accounts whose identity is already verified. In the current
  -- production snapshot Facebook is verified; YouTube remains gated until its
  -- OAuth channel identity has been checked by the worker.
  if private.video_distribution_is_enabled() then
    select pg_catalog.array_agg(p.platform order by p.platform)
      into v_platforms
    from public.social_platforms p
    where p.platform in ('facebook', 'youtube')
      and p.enabled = true
      and p.names_verified = true;

    if coalesce(pg_catalog.cardinality(v_platforms), 0) > 0 then
      perform public.enqueue_video_distribution(
        v_video_id,
        v_platforms,
        pg_catalog.jsonb_build_object('caption', coalesce(v_caption, ''))
      );
    end if;
  end if;
end;
$function$;

revoke all on function public.approve_video_generation(uuid) from public, anon;
grant execute on function public.approve_video_generation(uuid) to authenticated, service_role;

commit;
