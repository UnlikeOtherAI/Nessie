ALTER TABLE "runs" ADD COLUMN "authorization_origin" JSONB;
-- Existing rows remain legacy. Only newly created runs await their first enqueue.
ALTER TABLE "runs" ADD COLUMN "authority_capture_pending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "runs" ALTER COLUMN "authority_capture_pending" SET DEFAULT true;
ALTER TABLE "runs" ADD CONSTRAINT "run_authority_capture_shape"
CHECK (NOT authority_capture_pending OR authorization_origin IS NULL);

CREATE FUNCTION preserve_run_authority_origin() RETURNS trigger AS $$
BEGIN
  IF NOT OLD.authority_capture_pending AND
    (NEW.authorization_origin IS DISTINCT FROM OLD.authorization_origin OR NEW.authority_capture_pending) THEN
    RAISE EXCEPTION 'Run authorization origin is immutable';
  END IF;
  IF OLD.authority_capture_pending AND
    ((NOT NEW.authority_capture_pending AND NEW.authorization_origin IS NULL) OR
      (NEW.authority_capture_pending AND NEW.authorization_origin IS NOT NULL)) THEN
    RAISE EXCEPTION 'Run authority capture must complete atomically';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER run_authority_origin_immutable BEFORE UPDATE ON "runs"
FOR EACH ROW EXECUTE FUNCTION preserve_run_authority_origin();
