-- Team A idempotency can never suppress Team B delivery or execution.
DROP INDEX IF EXISTS public.queue_jobs_idempotency_key_key;
DROP INDEX IF EXISTS public.thread_stream_events_idempotency_key_key;
DROP INDEX IF EXISTS public.realtime_events_idempotency_key_key;
CREATE UNIQUE INDEX queue_jobs_organization_id_team_id_topic_idempotency_key_key
 ON public.queue_jobs(organization_id,team_id,topic,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX thread_stream_events_organization_id_team_id_idempotency_key_key
 ON public.thread_stream_events(organization_id,team_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX realtime_events_organization_id_team_id_idempotency_key_key
 ON public.realtime_events(organization_id,team_id,idempotency_key) WHERE idempotency_key IS NOT NULL;
ALTER TABLE public.realtime_events ALTER COLUMN delivery_kind SET DEFAULT 'durable_ws';
SELECT security.record_table_contracts('public',ARRAY['queue_jobs','thread_stream_events','realtime_events']);
