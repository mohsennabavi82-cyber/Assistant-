create function lifeos_ops.run_push() returns void language plpgsql security definer set search_path='' as $$
begin
 if exists(
   select 1 from public.lifeos_scheduled_notifications n join lifeos_ops.push_devices d on d.user_id=n.user_id
   left join lifeos_ops.push_receipts r on r.device=d.id and r.item=n.item_id and r.kind=n.kind and r.due=n.due_at
   where n.kind in ('event','reminder') and n.due_at between greatest(d.since_at,now()-interval '5 minutes') and now()
   and (r.device is null or (not r.sent and r.attempts<3 and r.claimed<now()-interval '40 seconds'))
 ) then
   perform net.http_post(
      url:='https://yjvrxgvvixqgazuvvhxy.supabase.co/functions/v1/lifeos-push',
      headers:=jsonb_build_object('Content-Type','application/json','apikey',(select decrypted_secret from vault.decrypted_secrets where name='lifeos_reminder_publishable_key'),'x-lifeos-cron-token',(select decrypted_secret from vault.decrypted_secrets where name='lifeos_reminder_cron_token')),
      body:='{}'::jsonb,timeout_milliseconds:=50000
   );
 end if;
end $$;
revoke all on function lifeos_ops.run_push() from public,anon,authenticated;
select cron.schedule('lifeos-iphone-due','* * * * *','select lifeos_ops.run_push()');
select cron.schedule('lifeos-iphone-clean','19 2 * * *',$job$
 delete from lifeos_ops.push_receipts where due<now()-interval '3 days';
 delete from lifeos_ops.push_devices d where not exists(select 1 from auth.sessions s where s.id=d.sid and s.user_id=d.user_id and (s.not_after is null or s.not_after>now()));
$job$);