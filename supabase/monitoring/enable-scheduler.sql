-- Run after the monitoring migration/function and Google authorization are configured.
-- Enable pg_cron and pg_net in the matching Supabase project's Extensions page first.
-- Store these Vault entries through the Dashboard (never commit their secret values):
-- stec_monitoring_project_url = https://<verified-project-ref>.supabase.co
-- stec_monitoring_worker_secret = same value as Edge secret MONITORING_WORKER_SECRET
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='stec_monitoring_project_url')
    or not exists(select 1 from vault.decrypted_secrets where name='stec_monitoring_worker_secret') then
    raise exception 'Monitoring scheduler needs its project URL and worker secret in Vault first';
  end if;
end $$;
select cron.schedule('stec-client-monitoring', '*/5 * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name='stec_monitoring_project_url') || '/functions/v1/client-monitoring',
    headers := jsonb_build_object('Content-Type','application/json','x-monitoring-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='stec_monitoring_worker_secret')),
    body := '{"mode":"worker","limit":20}'::jsonb,
    timeout_milliseconds := 120000
  );
$job$);
