create table public.lifeos_telegram_preferences (
 user_id uuid primary key references auth.users(id) on delete cascade,
 enabled boolean not null default true, events boolean not null default true, reminders boolean not null default true,
 morning boolean not null default true, evening boolean not null default true,
 morning_at text not null default '08:00', evening_at text not null default '21:00',
 lead integer not null default 0 check(lead in (0,5,10,15,30,45,60,120)),
 quiet boolean not null default false, quiet_from text not null default '22:00', quiet_to text not null default '07:00',
 check(morning_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and evening_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
 and quiet_from ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and quiet_to ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 check(not quiet or quiet_from<>quiet_to)
);
alter table public.lifeos_telegram_preferences enable row level security;
revoke all on public.lifeos_telegram_preferences from public,anon,authenticated;
grant select,insert,update on public.lifeos_telegram_preferences to authenticated;
grant select on public.lifeos_telegram_preferences to service_role;
create policy manage_own_preferences on public.lifeos_telegram_preferences for all to authenticated
 using (user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create function public.lifeos_can_notify(p public.lifeos_telegram_preferences,t timestamp) returns boolean
 language sql immutable security invoker set search_path='' as $$
 select coalesce(p.enabled,true) and (not coalesce(p.quiet,false) or
 case when p.quiet_from<p.quiet_to then t::time<p.quiet_from::time or t::time>=p.quiet_to::time
 else t::time>=p.quiet_to::time and t::time<p.quiet_from::time end)
$$;
revoke all on function public.lifeos_can_notify(public.lifeos_telegram_preferences,timestamp) from public,anon,authenticated;
grant execute on function public.lifeos_can_notify(public.lifeos_telegram_preferences,timestamp) to service_role;
create or replace function public.get_due_lifeos_notifications(p_now timestamptz default now())
returns table(user_id uuid,chat_id bigint,kind text,item_id text,title text,reminder_date text,reminder_time text,timezone text)
language sql stable security invoker set search_path='' as $$
 select n.user_id,l.chat_id,case when v.minutes>0 then 'early' else n.kind end,n.item_id,n.title,
 n.reminder_date::text,n.reminder_time,n.timezone
 from public.lifeos_scheduled_notifications n
 join public.lifeos_telegram_links l on l.user_id=n.user_id and l.chat_id is not null
 left join public.lifeos_telegram_preferences p on p.user_id=n.user_id
 cross join lateral (select 0 as minutes union all select p.lead where n.kind='event' and p.lead>0) v
 where n.due_at>p_now-interval '3 minutes' and n.due_at<=p_now+interval '120 minutes'
 and n.due_at-pg_catalog.make_interval(mins=>v.minutes) > p_now-interval '3 minutes'
 and n.due_at-pg_catalog.make_interval(mins=>v.minutes) <= p_now
 and case when n.kind='event' then coalesce(p.events,true) else coalesce(p.reminders,true) end
 and public.lifeos_can_notify(p,p_now at time zone n.timezone)
 and public.lifeos_can_notify(p,(n.due_at-pg_catalog.make_interval(mins=>v.minutes)) at time zone n.timezone)
$$;
create or replace function public.get_due_lifeos_digests(p_now timestamptz default now())
returns table(user_id uuid,chat_id bigint,data jsonb,kind text,reminder_date text,reminder_time text,timezone text)
language sql stable security invoker set search_path='' as $$
 with due as materialized (
 select a.user_id,l.chat_id,v.kind,s.at_local,v.hhmm,a.timezone
 from public.lifeos_schedule_accounts a
 join public.lifeos_telegram_links l on l.user_id=a.user_id and l.chat_id is not null
 left join public.lifeos_telegram_preferences p on p.user_id=a.user_id
 cross join lateral (values ('morning',coalesce(p.morning_at,'08:00'),coalesce(p.morning,true)),
 ('evening',coalesce(p.evening_at,'21:00'),coalesce(p.evening,true))) v(kind,hhmm,active)
 cross join lateral (select p_now at time zone a.timezone as t) localtime1
 cross join lateral (select (t::date+v.hhmm::time)-case when t::time<v.hhmm::time then interval '1 day' else interval '0' end as at_local) s
 where v.active and s.at_local>t-interval '4 minutes'
 and public.lifeos_can_notify(p,t) and public.lifeos_can_notify(p,s.at_local)
 )
 select x.user_id,x.chat_id,d.data,x.kind,x.at_local::date::text,x.hhmm,x.timezone
 from due x join public.lifeos_dashboard_data d on d.user_id=x.user_id
$$;
revoke all on function public.get_due_lifeos_digests(timestamptz),public.get_due_lifeos_notifications(timestamptz) from public,anon,authenticated;
grant execute on function public.get_due_lifeos_digests(timestamptz),public.get_due_lifeos_notifications(timestamptz) to service_role;