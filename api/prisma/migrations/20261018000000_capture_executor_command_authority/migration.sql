ALTER TABLE "executor_commands" ADD COLUMN "human_authority" JSONB;

CREATE FUNCTION preserve_executor_command_human_authority() RETURNS trigger AS $$
BEGIN
  IF NEW.human_authority IS DISTINCT FROM OLD.human_authority THEN
    RAISE EXCEPTION 'Executor command human authority is immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER executor_command_human_authority_immutable
BEFORE UPDATE ON "executor_commands"
FOR EACH ROW EXECUTE FUNCTION preserve_executor_command_human_authority();
