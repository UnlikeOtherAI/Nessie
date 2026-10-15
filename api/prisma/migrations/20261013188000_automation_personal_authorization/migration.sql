ALTER TABLE agent_triggers ADD COLUMN personal_inference_authorization jsonb;
ALTER TABLE agent_triggers ADD COLUMN personal_inference_authorization_revision integer NOT NULL DEFAULT 0;
ALTER TABLE agent_triggers ADD CONSTRAINT personal_automation_revision_nonnegative
  CHECK (personal_inference_authorization_revision >= 0);
CREATE FUNCTION reject_personal_automation_revision_rollback() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.personal_inference_authorization_revision < OLD.personal_inference_authorization_revision
    OR (NEW.personal_inference_authorization IS DISTINCT FROM OLD.personal_inference_authorization
      AND NEW.personal_inference_authorization_revision <= OLD.personal_inference_authorization_revision) THEN
    RAISE EXCEPTION 'Personal automation authorization changes require a new revision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER personal_automation_authorization_revision
BEFORE UPDATE OF personal_inference_authorization, personal_inference_authorization_revision ON agent_triggers
FOR EACH ROW EXECUTE FUNCTION reject_personal_automation_revision_rollback();
