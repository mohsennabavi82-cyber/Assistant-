create table public.lifeos_publishers (
 user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.lifeos_publishers enable row level security;
revoke all on public.lifeos_publishers from public,anon,authenticated;
grant select on public.lifeos_publishers to authenticated;
create policy self_only on public.lifeos_publishers for select to authenticated using(user_id=(select auth.uid()));

create table public.lifeos_bulletins (
 id uuid primary key default gen_random_uuid(),
 body text not null check(length(btrim(body)) between 1 and 600),
 created_at timestamptz not null default now(),
 days integer not null default 7 check(days in (1,7,30)),
 withdrawn boolean not null default false
);
create index lifeos_live_bulletins on public.lifeos_bulletins(created_at desc) where not withdrawn;
alter table public.lifeos_bulletins enable row level security;
revoke all on public.lifeos_bulletins from public,anon,authenticated;
grant select,insert(body,days),update(withdrawn) on public.lifeos_bulletins to authenticated;
create policy live_only on public.lifeos_bulletins for select to authenticated using
 ((not withdrawn and created_at+days*interval '24 hours'>now()) or (select exists(select 1 from public.lifeos_publishers where user_id=auth.uid())));
create policy publishers_create on public.lifeos_bulletins for insert to authenticated with check
 ((select exists(select 1 from public.lifeos_publishers where user_id=auth.uid())));
create policy publishers_withdraw on public.lifeos_bulletins for update to authenticated using
 (not withdrawn and (select exists(select 1 from public.lifeos_publishers where user_id=auth.uid()))) with check(withdrawn);
create function public.lifeos_bell() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('admin',exists(select 1 from public.lifeos_publishers where user_id=auth.uid()),
 'messages',coalesce((select jsonb_agg(jsonb_build_object('id',id,'body',body,'until',created_at+days*interval '24 hours') order by created_at desc)
 from public.lifeos_bulletins where not withdrawn and created_at>now()-interval '30 days' and created_at+days*interval '24 hours'>now()),'[]'::jsonb))
$$;
revoke all on function public.lifeos_bell() from public,anon;
grant execute on function public.lifeos_bell() to authenticated;
-- Provision the publisher separately by verified user ID in the SQL editor.