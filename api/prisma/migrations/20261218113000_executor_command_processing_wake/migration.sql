-- Wake the paired computer's doorbell when an executor.command queue job is
-- claimed into `processing`, which is the moment `pollExecutorCommandInTransaction`
-- actually makes the command deliverable. Without this, the INSERT trigger on
-- `executor_commands` fires while the queue job is still `pending` and the daemon
-- waits up to `EXECUTOR_DAEMON_POLL_SECONDS` (15 s) for its next poll.
CREATE OR REPLACE FUNCTION public.nessie_executor_command_processing_wake() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM nessie_executor_daemon_wake(b.executor_id, 'commands', false)
  FROM executor_commands c
  JOIN executor_bindings b ON b.id = c.binding_id
  WHERE c.queue_job_id = NEW.id
    AND c.state = 'leased';
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS queue_jobs_executor_command_processing_wake ON public.queue_jobs;
CREATE TRIGGER queue_jobs_executor_command_processing_wake
  AFTER UPDATE OF status ON public.queue_jobs
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM 'processing' AND NEW.status = 'processing' AND NEW.topic = 'executor.command')
  EXECUTE FUNCTION public.nessie_executor_command_processing_wake();
