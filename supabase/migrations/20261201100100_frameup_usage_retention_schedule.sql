-- FrameUp usage logs: switch ON the daily purge with pg_cron
-- (USAGE-RETENTION lane, 2026-12-01). DRAFT - NOT APPLIED.
--
-- Needs 20261201100000_frameup_usage_retention.sql first.
--
-- RUN THIS ONLY AFTER the Dashboard follow-up ships (it reads
-- frameup_usage_daily / frameup_ai_usage_daily for days older than the
-- window, and its "counted from <date>" notices no longer take the oldest
-- remaining row as the day tracking began). From the first night after this
-- runs, rows older than 8 days are deleted and only their daily counts remain.
--
-- Before running:
--   select * from pg_extension where extname = 'pg_cron';
--   select * from public.frameup_usage_retention_preview();   -- dry run
--
-- No pg_cron? Set FRAMEUP_USAGE_RETENTION=on in Vercel instead: the daily
-- /api/ai-budget-watch cron then runs the same two purges. Either alone is
-- enough; both together are harmless.
--
-- cron.schedule with a job name replaces an existing job of that name, so
-- running this file again is safe. 03:37 / 03:47 UTC: after midnight UTC,
-- away from the other purges (03:17, 03:27) and the Vercel crons.
--
-- Undo (stops deleting; rows already purged stay gone):
--   do $$ begin
--     if exists (select 1 from pg_extension where extname = 'pg_cron') then
--       perform cron.unschedule(jobid) from cron.job
--         where jobname in ('frameup-purge-usage-events', 'frameup-purge-ai-usage');
--     end if;
--   end $$;

do $$
begin
  if to_regprocedure('public.frameup_purge_usage_events(interval, integer)') is null
     or to_regprocedure('public.frameup_purge_ai_usage(interval, integer)') is null then
    raise exception 'Run 20261201100000_frameup_usage_retention.sql first.';
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('frameup-purge-usage-events', '37 3 * * *', 'select public.frameup_purge_usage_events()');
    perform cron.schedule('frameup-purge-ai-usage', '47 3 * * *', 'select public.frameup_purge_ai_usage()');
  else
    raise notice 'pg_cron is not installed: nothing scheduled. Set FRAMEUP_USAGE_RETENTION=on in Vercel so the daily /api/ai-budget-watch cron runs the purges.';
  end if;
end $$;
