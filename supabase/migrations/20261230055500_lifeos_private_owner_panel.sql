create table lifeos_ops.panel_owner (
  singleton boolean primary key default true check(singleton),
  user_id uuid not null references auth.users(id) on delete cascade,
  started_at timestamptz not null default now()
);
create table lifeos_ops.app_seen (
  user_id uuid primary key references auth.users(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table lifeos_ops.panel_owner enable row level security;
alter table lifeos_ops.app_seen enable row level security;
revoke all on lifeos_ops.panel_owner,lifeos_ops.app_seen from public,anon,authenticated;
-- Provision the verified owner's UUID separately in the private schema. No automatic grants.
create function public.lifeos_app_visit() returns boolean language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
  if uid is null or not exists(select 1 from auth.sessions s where s.user_id=uid and s.id=(auth.jwt()->>'session_id')::uuid and (s.not_after is null or s.not_after>now())) then return false; end if;
  insert into lifeos_ops.app_seen as t(user_id) values(uid)
    on conflict(user_id) do update set seen_at=now() where t.seen_at < now()-interval '10 minutes' or (t.seen_at at time zone 'Asia/Tehran')::date<>(now() at time zone 'Asia/Tehran')::date;
  return exists(select 1 from lifeos_ops.panel_owner where user_id=uid);
end $$;
create function public.lifeos_owner_stats() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid(); d date:=(now() at time zone 'Asia/Tehran')::date; midnight timestamptz:=d::timestamp at time zone 'Asia/Tehran'; started timestamptz;
begin
  select o.started_at into started from lifeos_ops.panel_owner o
    join auth.sessions s on s.user_id=o.user_id
    join auth.users u on u.id=o.user_id
    where o.user_id=uid and s.id=(auth.jwt()->>'session_id')::uuid
      and (s.not_after is null or s.not_after>now()) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now());
  if started is null then raise insufficient_privilege using message='Access denied'; end if;
  return jsonb_build_object(
    'at',now(),'started',started,
    'accounts',(select count(*) from auth.users where deleted_at is null),
    'newToday',(select count(*) from auth.users where created_at>=midnight and deleted_at is null),
    'newWeek',(select count(*) from auth.users where created_at>=midnight-interval '6 days' and deleted_at is null),
    'active',(select jsonb_build_array(count(*) filter(where seen_at>=midnight),count(*) filter(where seen_at>=midnight-interval '6 days'),count(*) filter(where seen_at>=midnight-interval '29 days')) from lifeos_ops.app_seen where seen_at>=midnight-interval '29 days'),
    'ai',(select jsonb_build_array(coalesce(sum(daily),0),count(*) filter(where daily>0),count(*) filter(where daily>=30)) from lifeos_ops.ai_usage where day_bucket=d),
    'linked',(select count(distinct user_id) from public.lifeos_telegram_links where chat_id is not null),
    'sent',(select count(*) from public.lifeos_reminder_deliveries where sent_at>=midnight),
    'scheduled',(select count(*) from public.lifeos_scheduled_notifications where due_at>=now()),
    'dbBytes',pg_database_size(current_database())
  );
end $$;
revoke all on function public.lifeos_app_visit(), public.lifeos_owner_stats() from public,anon,authenticated;
grant execute on function public.lifeos_app_visit(), public.lifeos_owner_stats() to authenticated;