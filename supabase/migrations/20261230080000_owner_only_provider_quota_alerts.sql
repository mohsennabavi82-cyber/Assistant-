create table lifeos_ops.quota_alert (
 provider text primary key check(provider in ('openrouter','groq_text','groq_voice')),
 cycle date not null, remaining bigint not null, ceiling bigint not null,
 claim uuid not null, claimed_at timestamptz not null, sent_at timestamptz
);
alter table lifeos_ops.quota_alert enable row level security;
revoke all on lifeos_ops.quota_alert from public,anon,authenticated;
create function public.lifeos_claim_quota_alerts(p_limit bigint,p_remaining bigint,p_checked timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare dest bigint; item record; ticket uuid; day_key date:=(now() at time zone 'UTC')::date;
  output jsonb:='[]'::jsonb;
begin
 select t.chat_id into dest from lifeos_ops.panel_owner o
 join auth.users u on u.id=o.user_id
 join public.lifeos_telegram_links t on t.user_id=o.user_id
 where u.deleted_at is null and (u.banned_until is null or u.banned_until<=now())
 and t.chat_id>0 and t.linked_at is not null
 and not exists(select 1 from public.lifeos_telegram_links x where x.chat_id=t.chat_id and x.user_id<>o.user_id);
 if dest is null then return output; end if;
 for item in
  select provider,ceiling,remaining,reported from lifeos_ops.provider_meter where provider in ('groq_text','groq_voice')
  union all select 'openrouter',p_limit,p_remaining,p_checked
 loop
   if item.reported is null or item.reported<now()-interval '10 minutes'
      or (item.reported at time zone 'UTC')::date<>day_key or item.ceiling is null or item.ceiling<=0
      or item.remaining is null or item.remaining<0 or item.remaining::numeric*100>item.ceiling::numeric*15 then continue; end if;
   insert into lifeos_ops.quota_alert as q(provider,cycle,remaining,ceiling,claim,claimed_at)
    values(item.provider,day_key,item.remaining,item.ceiling,gen_random_uuid(),clock_timestamp())
    on conflict(provider) do update set cycle=excluded.cycle,remaining=excluded.remaining,ceiling=excluded.ceiling,
      claim=excluded.claim,claimed_at=excluded.claimed_at,sent_at=null
    where q.cycle<excluded.cycle or (q.cycle=excluded.cycle and q.sent_at is null and q.claimed_at<now()-interval '3 minutes')
    returning claim into ticket;
   if ticket is not null then
     output:=output||jsonb_build_array(jsonb_build_object('provider',item.provider,'remaining',item.remaining,'ceiling',item.ceiling,'ticket',ticket,'dest',dest::text));
   end if;
 end loop;
 return output;
end $$;
create function public.lifeos_finish_quota_alert(p_ticket uuid) returns void language sql security definer set search_path='' as $$
 update lifeos_ops.quota_alert set sent_at=now() where claim=p_ticket and sent_at is null;
$$;
revoke all on function public.lifeos_claim_quota_alerts(bigint,bigint,timestamptz), public.lifeos_finish_quota_alert(uuid) from public,anon,authenticated;
grant execute on function public.lifeos_claim_quota_alerts(bigint,bigint,timestamptz), public.lifeos_finish_quota_alert(uuid) to service_role;