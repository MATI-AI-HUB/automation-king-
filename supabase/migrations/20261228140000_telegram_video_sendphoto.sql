-- Telegram video posts: sendPhoto + escaped HTML caption (was sendMessage).
create or replace function public.post_videos_to_telegram()
returns void
language plpgsql
security definer
set search_path to 'pg_catalog', 'pg_temp'
as $fn$
declare
  bot text;
  chat text;
  v record;
begin
  update public.telegram_video_posts p
  set confirmed = true
  from net._http_response r
  where r.id = p.request_id and r.status_code = 200 and not p.confirmed;

  select regexp_replace(decrypted_secret, '\s', '', 'g') into bot
  from vault.decrypted_secrets where name = 'SOCIAL_TELEGRAM_BOT_TOKEN';

  select regexp_replace(decrypted_secret, '\s', '', 'g') into chat
  from vault.decrypted_secrets where name = 'SOCIAL_TELEGRAM_CHANNEL_ID';

  if bot is null or chat is null then return; end if;

  for v in
    select d.youtube_id, d.title_bn, d.thumbnail_url
    from public.videos d
    join public.video_generation_jobs j on j.video_id = d.id and j.claimed_by = 'bv-renderer'
    left join public.telegram_video_posts p on p.youtube_id = d.youtube_id
    where d.status = 'published'
      and d.created_at > now() - interval '12 hours'
      and (p.youtube_id is null or (not p.confirmed and p.attempts < 24 and p.sent_at < now() - interval '30 minutes'))
    order by d.created_at limit 3
  loop
    insert into public.telegram_video_posts as t (youtube_id, request_id, attempts, sent_at)
    values (
      v.youtube_id,
      net.http_post(
        url := 'https://api.telegram.org/bot' || bot || '/sendPhoto',
        body := jsonb_build_object(
          'chat_id', chat,
          'parse_mode', 'HTML',
          'photo', coalesce(nullif(v.thumbnail_url, ''), 'https://i.ytimg.com/vi/' || v.youtube_id || '/hqdefault.jpg'),
          'caption', '<b>' || replace(replace(replace(left(v.title_bn, 700), '&', '&amp;'), '<', '&lt;'), '>', '&gt;') || '</b>' || E'\n\nhttps://www.youtube.com/watch?v=' || v.youtube_id
        ),
        timeout_milliseconds := 30000
      ),
      1, now()
    )
    on conflict (youtube_id) do update
    set request_id = excluded.request_id, attempts = t.attempts + 1, sent_at = now();
  end loop;
end
$fn$;
