-- Run ONLY after the GitHub workflow has published successfully.
-- Makes Render a fallback: it starts a slot only if nothing exists 30 minutes after slot time.
do $$
declare def text; old text := $q$between now() - interval '90 minutes' and now();$q$;
begin
  select pg_get_functiondef(p.oid) into def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'video_slot_tick';
  if def is null or position(old in def) = 0 then raise exception 'video_slot_tick changed; nothing done'; end if;
  execute replace(def, old, $q$between now() - interval '90 minutes' and now() - interval '30 minutes';$q$);
end $$;
