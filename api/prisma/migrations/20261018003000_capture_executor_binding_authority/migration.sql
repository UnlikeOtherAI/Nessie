ALTER TABLE "executor_bindings" ADD COLUMN "human_authority" JSONB;

CREATE FUNCTION preserve_executor_binding_human_authority() RETURNS trigger AS $$
BEGIN
  IF NEW.human_authority IS DISTINCT FROM OLD.human_authority THEN
    RAISE EXCEPTION 'Executor binding human authority is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER executor_binding_human_authority_immutable
BEFORE UPDATE ON "executor_bindings"
FOR EACH ROW EXECUTE FUNCTION preserve_executor_binding_human_authority();
