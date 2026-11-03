-- Run as postgres after both sessions have committed.
begin;
delete from public.video_distribution_jobs
where id='52000000-0000-4000-8000-000000000001'::uuid;
delete from public.videos
where id='52000000-0000-4000-8000-000000000002'::uuid;
commit;
