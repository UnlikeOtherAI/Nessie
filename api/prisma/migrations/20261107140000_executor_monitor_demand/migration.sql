ALTER TABLE "executors" ADD COLUMN "monitor_requested_until" TIMESTAMP(3);

-- Opening an idle monitor wakes the executor on whichever API replica holds
-- its doorbell. Renewals keep one stream alive without creating another one.
CREATE FUNCTION nessie_executor_monitor_view_wake() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.monitor_requested_until > clock_timestamp()
    AND (OLD.monitor_requested_until IS NULL OR OLD.monitor_requested_until <= clock_timestamp()) THEN
    PERFORM nessie_executor_daemon_wake(NEW.id, 'heartbeat', false);
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER executor_monitor_view_daemon_wake AFTER UPDATE OF "monitor_requested_until" ON "executors"
FOR EACH ROW EXECUTE FUNCTION nessie_executor_monitor_view_wake();
