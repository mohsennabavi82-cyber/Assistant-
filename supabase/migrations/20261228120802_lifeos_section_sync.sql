create schema if not exists lifeos_ops;
revoke all on schema lifeos_ops from public, anon, authenticated;
create table lifeos_ops.snapshots(
 user_id uuid primary key references auth.users(id) on delete cascade,
 captured_at timestamptz not null default now(),data jsonb not null);
alter table lifeos_ops.snapshots enable row level security;
create function lifeos_ops.snapshot() returns void language sql set search_path='' as $$
 insert into lifeos_ops.snapshots as b(user_id,data)
 select d.user_id,d.data from public.lifeos_dashboard_data d
 on conflict(user_id) do update set data=excluded.data,captured_at=now()
 where b.data is distinct from excluded.data
$$;
select lifeos_ops.snapshot();
select cron.schedule('lifeos-daily-snapshot','22 0 * * *','select lifeos_ops.snapshot()');
select cron.schedule('lifeos-log-retention','*/15 * * * *',$job$delete from cron.job_run_details where jobid in (select jobid from cron.job where jobname in ('lifeos-telegram-reminders','lifeos-log-retention','lifeos-daily-snapshot')) and end_time < now()-interval '72 hours'$job$);
create view lifeos_ops.capacity with (security_invoker=true) as
select pg_size_pretty(pg_database_size(current_database())) as database_size,
round(100.0*pg_database_size(current_database())/500000000,2) as pct_of_500mb,
(select count(*) from auth.users) as accounts,
(select count(*) from public.lifeos_dashboard_data) dashboards,
(select count(*) from lifeos_ops.snapshots) snapshots,
(select max(captured_at) from lifeos_ops.snapshots) last_snapshot_change,
(select count(*) from cron.job_run_details where status='failed' and start_time>now()-interval '24 hours') job_failures_24h,
pg_size_pretty(pg_total_relation_size('cron.job_run_details')) log_size;
create function public.lifeos_sync(p_user uuid,p_known jsonb,p_patch jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare d jsonb; k text; v jsonb; versions jsonb:='{}'; changes jsonb:='{}'; w boolean:=p_patch<>'{}'::jsonb;
begin
 if p_user is null or (auth.uid() is distinct from p_user and current_user<>'service_role') then raise exception 'not authorized'; end if;
 if jsonb_typeof(p_known) is distinct from 'object' or jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'invalid request'; end if;
 if w then
   insert into public.lifeos_dashboard_data(user_id) values(p_user) on conflict(user_id) do nothing;
   select data into strict d from public.lifeos_dashboard_data where user_id=p_user for update;
 else
   select data into d from public.lifeos_dashboard_data where user_id=p_user;
 end if;
 d:=coalesce(d,'{"notes":[],"events":[],"reminders":[],"tasks":[],"activity":[]}'::jsonb);
 for k,v in select key,value from jsonb_each(p_patch) loop
   if k not in ('tasks','notes','events','reminders','activity') or jsonb_typeof(v)<>'array' then raise exception 'invalid section'; end if;
   if (p_known->>k) is distinct from md5(coalesce(d->k,'[]'::jsonb)::text) and d->k is distinct from v then
     raise exception 'lifeos_conflict';
   end if;
 end loop;
 if w and d is distinct from (d||p_patch) then
   update public.lifeos_dashboard_data set data=d||p_patch,updated_at=clock_timestamp() where user_id=p_user returning data into strict d;
 end if;
 for k,v in select key,value from jsonb_each(d) loop
   if not w or p_patch ? k then
     versions:=versions||jsonb_build_object(k,md5(v::text));
     if not w and (p_known->>k) is distinct from md5(v::text) then changes:=changes||jsonb_build_object(k,v); end if;
   end if;
 end loop;
 return jsonb_build_object('versions',versions,'changes',changes);
end $$;
revoke all on function public.lifeos_sync(uuid,jsonb,jsonb) from public,anon;
grant execute on function public.lifeos_sync(uuid,jsonb,jsonb) to authenticated,service_role;
drop trigger lifeos_sync_schedule_data on public.lifeos_dashboard_data;
create trigger lifeos_schedule_insert after insert on public.lifeos_dashboard_data for each row execute function public.sync_lifeos_schedule_data_trigger();
create trigger lifeos_sync_schedule_data after update of data on public.lifeos_dashboard_data for each row
when ((old.data->'events') is distinct from (new.data->'events') or (old.data->'reminders') is distinct from (new.data->'reminders') or (old.data->'timezone') is distinct from (new.data->'timezone') or (old.data#>>'{settings,timezone}') is distinct from (new.data#>>'{settings,timezone}'))
execute function public.sync_lifeos_schedule_data_trigger();