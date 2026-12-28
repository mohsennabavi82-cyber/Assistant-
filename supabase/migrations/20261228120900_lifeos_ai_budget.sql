create table lifeos_ops.ai_usage(
 user_id uuid primary key references auth.users(id) on delete cascade,
 day_bucket date not null,minute_bucket timestamptz not null, daily int not null, per_minute int not null);
alter table lifeos_ops.ai_usage enable row level security;
grant usage on schema lifeos_ops to service_role;
grant select,insert,update on lifeos_ops.ai_usage to service_role;
create function public.lifeos_ai_allow(p_user uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare today date := (now() at time zone 'Asia/Tehran')::date; m timestamptz:=date_trunc('minute',now());
begin
 insert into lifeos_ops.ai_usage as a values (p_user,today,m,1,1)
 on conflict (user_id) do update set
 day_bucket=today,minute_bucket=m,
 daily=case when a.day_bucket=today then a.daily+1 else 1 end,
 per_minute=case when a.minute_bucket=m then a.per_minute+1 else 1 end
 where (a.day_bucket<>today or a.daily<30) and (a.minute_bucket<>m or a.per_minute<5);
 return found;
end $$;
revoke all on function public.lifeos_ai_allow(uuid) from public,anon,authenticated;
grant execute on function public.lifeos_ai_allow(uuid) to service_role;