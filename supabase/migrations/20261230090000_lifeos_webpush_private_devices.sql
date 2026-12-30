create table lifeos_ops.push_devices (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 sid uuid not null, endpoint text not null unique check(length(endpoint)<=1600 and endpoint like 'https://web.push.apple.com/%'),
 keys jsonb not null, since_at timestamptz not null default now(), tested timestamptz,
 unique(user_id,sid)
);
create table lifeos_ops.push_receipts (
 device uuid not null references lifeos_ops.push_devices(id) on delete cascade,
 kind text not null,item text not null,due timestamptz not null,
 attempts int not null default 1, claimed timestamptz not null default now(),sent boolean not null default false,
 primary key(device,kind,item,due)
);
alter table lifeos_ops.push_devices enable row level security;
alter table lifeos_ops.push_receipts enable row level security;
revoke all on lifeos_ops.push_devices,lifeos_ops.push_receipts from public,anon,authenticated;

create function public.lifeos_push_keys(p_seed jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare pair jsonb;
begin
 perform pg_advisory_xact_lock(18734001);
 select decrypted_secret::jsonb into pair from vault.decrypted_secrets where name='lifeos_webpush_v1';
 if pair is null and p_seed is not null then
   perform vault.create_secret(p_seed::text,'lifeos_webpush_v1'); pair:=p_seed;
 end if;
 return pair;
end $$;

create function public.lifeos_push_device(p_user uuid,p_sid uuid,p_action text,p_sub jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d lifeos_ops.push_devices%rowtype;
begin
 if not exists(select 1 from auth.sessions s where s.id=p_sid and s.user_id=p_user and (s.not_after is null or s.not_after>now())) then raise insufficient_privilege; end if;
 if p_action='disable' then
   delete from lifeos_ops.push_devices where user_id=p_user and sid=p_sid;
   return jsonb_build_object('enabled',false);
 end if;
 if p_action='enable' then
   delete from lifeos_ops.push_devices where user_id=p_user and (sid=p_sid or endpoint=p_sub->>'endpoint');
   insert into lifeos_ops.push_devices(user_id,sid,endpoint,keys) values(p_user,p_sid,p_sub->>'endpoint',p_sub->'keys');
 end if;
 select * into d from lifeos_ops.push_devices where user_id=p_user and sid=p_sid for update;
 if p_action='test' and d.id is not null then
   if d.tested>now()-interval '30 seconds' then return '{"wait":true}'::jsonb;end if;
   update lifeos_ops.push_devices set tested=now() where id=d.id;
   return jsonb_build_object('id',d.id,'endpoint',d.endpoint,'keys',d.keys);
 end if;
 return jsonb_build_object('enabled',d.id is not null and d.endpoint=p_sub->>'endpoint');
end $$;

create function public.lifeos_claim_webpush() returns jsonb language sql security definer set search_path='' as $$
 with due as materialized (
  select d.id,d.endpoint,d.keys,n.kind,n.item_id,n.due_at,left(n.title,160) title,n.reminder_time
  from public.lifeos_scheduled_notifications n join lifeos_ops.push_devices d on d.user_id=n.user_id
  join auth.sessions s on s.id=d.sid and s.user_id=d.user_id
  join auth.users u on u.id=d.user_id
  left join lifeos_ops.push_receipts r on r.device=d.id and r.item=n.item_id and r.kind=n.kind and r.due=n.due_at
  where n.kind in ('event','reminder') and n.due_at between greatest(d.since_at,now()-interval '5 minutes') and now()
  and u.deleted_at is null and (u.banned_until is null or u.banned_until<=now()) and (s.not_after is null or s.not_after>now())
  and (r.device is null or (not r.sent and r.attempts<3 and r.claimed<now()-interval '40 seconds'))
  order by n.due_at limit 60
 ), picked as (
  insert into lifeos_ops.push_receipts as r(device,kind,item,due)
  select id,kind,item_id,due_at from due
  on conflict(device,kind,item,due) do update set attempts=r.attempts+1,claimed=now()
    where not r.sent and r.attempts<3 and r.claimed<now()-interval '40 seconds'
  returning device,item,kind,due
 )
 select coalesce(jsonb_agg(to_jsonb(d)),'[]'::jsonb) from due d join picked p on p.device=d.id and p.item=d.item_id and p.kind=d.kind and p.due=d.due_at;
$$;
create function public.lifeos_finish_webpush(p_results jsonb) returns void language plpgsql security definer set search_path='' as $$
declare a jsonb;
begin
 for a in select value from jsonb_array_elements(p_results) loop
   if (a->>'status')::int in (404,410) then
     delete from lifeos_ops.push_devices where id=(a->>'id')::uuid;
   elsif (a->>'status')::int between 200 and 299 then
     update lifeos_ops.push_receipts set sent=true where device=(a->>'id')::uuid and kind=a->>'kind' and item=a->>'item' and due=(a->>'due')::timestamptz;
   end if;
 end loop;
end $$;
revoke all on function public.lifeos_push_keys(jsonb),public.lifeos_push_device(uuid,uuid,text,jsonb),public.lifeos_claim_webpush(),public.lifeos_finish_webpush(jsonb) from public,anon,authenticated;
grant execute on function public.lifeos_push_keys(jsonb),public.lifeos_push_device(uuid,uuid,text,jsonb),public.lifeos_claim_webpush(),public.lifeos_finish_webpush(jsonb) to service_role;