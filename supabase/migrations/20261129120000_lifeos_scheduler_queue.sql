create table if not exists public.lifeos_schedule_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'Asia/Tehran'
);

create table if not exists public.lifeos_scheduled_notifications (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('reminder', 'event')),
  item_id text not null,
  title text not null,
  reminder_date date not null,
  reminder_time text not null,
  timezone text not null,
  due_at timestamptz not null,
  primary key (user_id, kind, item_id)
);
create index if not exists lifeos_scheduled_notifications_due_at_idx
  on public.lifeos_scheduled_notifications (due_at);

alter table public.lifeos_schedule_accounts enable row level security;
alter table public.lifeos_scheduled_notifications enable row level security;
revoke all on public.lifeos_schedule_accounts from anon, authenticated;
revoke all on public.lifeos_scheduled_notifications from anon, authenticated;
grant all on public.lifeos_schedule_accounts to service_role;
grant all on public.lifeos_scheduled_notifications to service_role;

create or replace function public.lifeos_safe_schedule_at(p_date text, p_time text, p_timezone text)
returns timestamptz
language plpgsql immutable set search_path = ''
as $$
begin
  if p_date !~ '^\d{4}-\d{2}-\d{2}$' or p_time !~ '^([01]\d|2[0-3]):[0-5]\d$' then
    return null;
  end if;
  return ((p_date || ' ' || p_time)::timestamp without time zone at time zone p_timezone);
exception when others then
  return null;
end;
$$;
revoke all on function public.lifeos_safe_schedule_at(text, text, text) from public, anon, authenticated;

create or replace function public.sync_lifeos_schedule_data(p_user_id uuid, p_data jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_timezone text;
begin
  delete from public.lifeos_scheduled_notifications where user_id = p_user_id;

  v_timezone := coalesce(
    nullif(p_data #>> '{settings,timezone}', ''),
    nullif(p_data ->> 'timezone', ''),
    (select e.item ->> 'timezone'
       from jsonb_array_elements(case when jsonb_typeof(p_data -> 'reminders') = 'array' then p_data -> 'reminders' else '[]'::jsonb end) as e(item)
      where nullif(e.item ->> 'timezone', '') is not null limit 1),
    (select e.item ->> 'timezone'
       from jsonb_array_elements(case when jsonb_typeof(p_data -> 'events') = 'array' then p_data -> 'events' else '[]'::jsonb end) as e(item)
      where nullif(e.item ->> 'timezone', '') is not null limit 1),
    'Asia/Tehran'
  );
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = v_timezone) then
    v_timezone := 'Asia/Tehran';
  end if;

  insert into public.lifeos_schedule_accounts (user_id, timezone)
  values (p_user_id, v_timezone)
  on conflict (user_id) do update set timezone = excluded.timezone;

  with items as (
    select 'reminder'::text as kind, e.item
      from jsonb_array_elements(case when jsonb_typeof(p_data -> 'reminders') = 'array' then p_data -> 'reminders' else '[]'::jsonb end) as e(item)
    union all
    select 'event'::text as kind, e.item
      from jsonb_array_elements(case when jsonb_typeof(p_data -> 'events') = 'array' then p_data -> 'events' else '[]'::jsonb end) as e(item)
  ), prepared as (
    select i.kind, i.item, coalesce(nullif(i.item ->> 'timezone', ''), v_timezone) as item_timezone,
           public.lifeos_safe_schedule_at(i.item ->> 'date', i.item ->> 'time', coalesce(nullif(i.item ->> 'timezone', ''), v_timezone)) as due_at
      from items i
     where nullif(i.item ->> 'id', '') is not null
  )
  insert into public.lifeos_scheduled_notifications
    (user_id, kind, item_id, title, reminder_date, reminder_time, timezone, due_at)
  select p_user_id, kind, item ->> 'id', coalesce(nullif(item ->> 'title', ''), case when kind = 'event' then 'رویداد' else 'یادآوری' end),
         (due_at at time zone item_timezone)::date, item ->> 'time', item_timezone, due_at
    from prepared
   where due_at is not null
  on conflict (user_id, kind, item_id) do update set
    title = excluded.title,
    reminder_date = excluded.reminder_date,
    reminder_time = excluded.reminder_time,
    timezone = excluded.timezone,
    due_at = excluded.due_at;
end;
$$;
revoke all on function public.sync_lifeos_schedule_data(uuid, jsonb) from public, anon, authenticated;

create or replace function public.sync_lifeos_schedule_data_trigger()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.sync_lifeos_schedule_data(new.user_id, new.data);
  return new;
end;
$$;
revoke all on function public.sync_lifeos_schedule_data_trigger() from public, anon, authenticated;

drop trigger if exists lifeos_sync_schedule_data on public.lifeos_dashboard_data;
create trigger lifeos_sync_schedule_data
  after insert or update of data on public.lifeos_dashboard_data
  for each row execute function public.sync_lifeos_schedule_data_trigger();

do $$
declare r record;
begin
  for r in select user_id, data from public.lifeos_dashboard_data loop
    perform public.sync_lifeos_schedule_data(r.user_id, r.data);
  end loop;
end;
$$;

create or replace function public.get_due_lifeos_notifications(p_now timestamptz default now())
returns table (
  user_id uuid, chat_id bigint, kind text, item_id text, title text,
  reminder_date text, reminder_time text, timezone text
)
language sql stable security definer set search_path = ''
as $$
  select n.user_id, l.chat_id, n.kind, n.item_id, n.title,
         n.reminder_date::text, n.reminder_time, n.timezone
    from public.lifeos_scheduled_notifications n
    join public.lifeos_telegram_links l on l.user_id = n.user_id
   where l.chat_id is not null
     and n.due_at <= p_now
     and n.due_at > p_now - interval '3 minutes';
$$;
revoke all on function public.get_due_lifeos_notifications(timestamptz) from public, anon, authenticated;
grant execute on function public.get_due_lifeos_notifications(timestamptz) to service_role;

create or replace function public.get_due_lifeos_digests(p_now timestamptz default now())
returns table (
  user_id uuid, chat_id bigint, data jsonb, kind text,
  reminder_date text, reminder_time text, timezone text
)
language sql stable security definer set search_path = ''
as $$
  with linked as (
    select a.user_id, l.chat_id, d.data, a.timezone,
           date_trunc('minute', p_now at time zone a.timezone) as local_minute
      from public.lifeos_schedule_accounts a
      join public.lifeos_telegram_links l on l.user_id = a.user_id and l.chat_id is not null
      join public.lifeos_dashboard_data d on d.user_id = a.user_id
  ), due as (
    select linked.*,
           case when extract(hour from local_minute) * 60 + extract(minute from local_minute) between 480 and 483 then 'morning'
                when extract(hour from local_minute) * 60 + extract(minute from local_minute) between 1260 and 1263 then 'evening'
           end as digest_kind
      from linked
  )
  select user_id, chat_id, data, digest_kind,
         to_char(local_minute::date, 'YYYY-MM-DD'),
         case when digest_kind = 'morning' then '08:00' else '21:00' end,
         timezone
    from due
   where digest_kind is not null;
$$;
revoke all on function public.get_due_lifeos_digests(timestamptz) from public, anon, authenticated;
grant execute on function public.get_due_lifeos_digests(timestamptz) to service_role;

