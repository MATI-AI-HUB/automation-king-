-- Human-reviewed social engagement queue. No unsolicited/bulk comment automation.
create table if not exists public.social_engagement_drafts (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('facebook')),
  target_post_url text not null check (target_post_url ~ '^https://(www\.)?facebook\.com/'),
  target_post_id text not null check (target_post_id ~ '^[0-9]+_[0-9]+$'),
  target_page_name text,
  article_id uuid references public.articles(id) on delete set null,
  comment_body text not null check (char_length(btrim(comment_body)) between 8 and 2000),
  status text not null default 'draft' check (status in ('draft','approved','publishing','published','rejected','failed')),
  created_by uuid not null references auth.users(id),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  published_by uuid references auth.users(id),
  published_at timestamptz,
  provider_comment_id text,
  error_code text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists social_engagement_status_created_idx
  on public.social_engagement_drafts(status, created_at desc);
create index if not exists social_engagement_target_idx
  on public.social_engagement_drafts(target_post_id, created_at desc);
alter table public.social_engagement_drafts enable row level security;
revoke all on public.social_engagement_drafts from anon, authenticated;
grant select, insert, update on public.social_engagement_drafts to service_role;
comment on table public.social_engagement_drafts is
  'Single-target, human-approved Facebook page engagement drafts; never a bulk comment sender.';
