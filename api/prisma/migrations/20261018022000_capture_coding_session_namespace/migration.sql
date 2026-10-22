ALTER TABLE "executor_bindings" ADD COLUMN "coding_session_owner_key" TEXT;
ALTER TABLE "executor_bindings" ADD CONSTRAINT "executor_bindings_coding_owner_key_digest"
  CHECK ("coding_session_owner_key" IS NULL OR "coding_session_owner_key" ~ '^sha256:[0-9a-f]{64}$');
CREATE FUNCTION preserve_executor_coding_owner_namespace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.coding_session_owner_key IS DISTINCT FROM OLD.coding_session_owner_key THEN
    RAISE EXCEPTION 'Executor coding owner namespace is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER executor_coding_owner_namespace_immutable BEFORE UPDATE ON executor_bindings
FOR EACH ROW EXECUTE FUNCTION preserve_executor_coding_owner_namespace();
