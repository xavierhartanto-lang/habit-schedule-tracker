-- Runs the notification check every 15 minutes. NOT a migration: it holds
-- your app's address and CRON_SECRET, so fill those in and run it once in
-- Supabase → SQL Editor after the app is online. Safe to run again (it
-- replaces the old schedule).
--
--   YOUR_APP_URL     e.g. https://whitespace-xyz.vercel.app   (no trailing slash)
--   YOUR_CRON_SECRET the same value as CRON_SECRET in Vercel

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid) from cron.job where jobname = 'whitespace-notifications';

select cron.schedule(
  'whitespace-notifications',
  '*/15 * * * *',
  $$
  select net.http_post(
    url := 'YOUR_APP_URL/api/push/tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer YOUR_CRON_SECRET',
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
  $$
);

-- To check it: select * from cron.job_run_details order by start_time desc limit 5;
-- To stop it:  select cron.unschedule('whitespace-notifications');
