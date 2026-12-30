create table lifeos_ops.provider_meter(
 provider text primary key check(provider in ('openrouter','groq_text','groq_voice')),
 first_seen timestamptz not null default now(), seen timestamptz not null default now(),
 calls bigint not null default 1, successes bigint not null default 0,
 reported timestamptz, ceiling bigint, remaining bigint
);
alter table lifeos_ops.provider_meter enable row level security;
revoke all on lifeos_ops.provider_meter from public,anon,authenticated;
create function public.lifeos_record_provider(p_service text,p_ok boolean,p_limit bigint,p_remaining bigint)
returns void language plpgsql security definer set search_path='' as $$
declare stamp timestamptz:=clock_timestamp(); ok int:=p_ok::int;
begin
 if p_limit is null or p_remaining is null or p_limit<=0 or p_remaining not between 0 and p_limit then
   p_limit:=null; p_remaining:=null;
 end if;
 insert into lifeos_ops.provider_meter as t(provider,seen,successes,reported,ceiling,remaining)
 values(p_service,stamp,ok,case when p_limit is not null then stamp end,p_limit,p_remaining)
 on conflict(provider) do update set
 calls=case when (t.seen at time zone 'UTC')::date=(stamp at time zone 'UTC')::date then t.calls+1 else 1 end,
 successes=case when (t.seen at time zone 'UTC')::date=(stamp at time zone 'UTC')::date then t.successes+ok else ok end,
 seen=stamp,reported=coalesce(excluded.reported,t.reported),ceiling=coalesce(excluded.ceiling,t.ceiling),remaining=coalesce(excluded.remaining,t.remaining);
end $$;
revoke all on function public.lifeos_record_provider(text,boolean,bigint,bigint) from public,anon,authenticated;
grant execute on function public.lifeos_record_provider(text,boolean,bigint,bigint) to service_role;
create function public.lifeos_owner_meters() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if not exists(select 1 from lifeos_ops.panel_owner o join auth.sessions s on s.user_id=o.user_id
 join auth.users u on u.id=o.user_id where o.user_id=uid and s.id=(auth.jwt()->>'session_id')::uuid
 and (s.not_after is null or s.not_after>now()) and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()))
 then raise insufficient_privilege using message='Access denied'; end if;
 return coalesce((select jsonb_object_agg(provider,to_jsonb(m)) from lifeos_ops.provider_meter m),'{}'::jsonb);
end $$;
revoke all on function public.lifeos_owner_meters() from public,anon,authenticated;
grant execute on function public.lifeos_owner_meters() to authenticated;