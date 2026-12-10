-- Stage 3 daily dispatch; intentionally no actual credentials in migration.
-- Vault contains only the dedicated cron invocation token, NOT the KASI API key.
-- Edge Function secret OLLI_KASI_CRON_TOKEN must match Vault secret olli_kasi_cron_token.
-- Without Vault token, no requests are enqueued.
create or replace function private.olli_kasi_dispatch_daily()
returns void language plpgsql security invoker set search_path='' as $$
declare
 v_token text; v_year integer; v_month integer; y integer;
begin
 select decrypted_secret into v_token from vault.decrypted_secrets where name='olli_kasi_cron_token' limit 1;
 if v_token is null or length(trim(v_token))<32 then return; end if;
 v_year:=extract(year from now() at time zone 'Asia/Seoul')::integer;
 -- 17:00..17:55 UTC = 02:00..02:55 KST, one month per five-minute slice.
 v_month:=floor(extract(minute from now() at time zone 'UTC')/5)::integer+1;
 for y in greatest(2027,v_year)..v_year+4 loop
  perform net.http_post(
   url:='https://fvkxipjwgeyosgnfhdnx.supabase.co/functions/v1/olli-kasi-holiday-sync',
   headers:=jsonb_build_object('Content-Type','application/json','x-olli-cron-token',v_token),
   body:=jsonb_build_object('year',y,'month',v_month),
   timeout_milliseconds:=30000
  );
 end loop;
end $$;
revoke all on function private.olli_kasi_dispatch_daily() from public,anon,authenticated,service_role;
-- Existing extensions pg_cron and pg_net are installed in production.
select cron.schedule('olli-kasi-holiday-daily','*/5 17 * * *','select private.olli_kasi_dispatch_daily();');
