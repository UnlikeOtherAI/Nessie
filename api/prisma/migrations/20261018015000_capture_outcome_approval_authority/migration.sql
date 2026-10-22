ALTER TABLE "outcome_job_setup_revisions" ADD COLUMN "approved_actor_context" JSONB;

CREATE FUNCTION preserve_outcome_approval_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL AND (
    NEW.approved_actor_context IS DISTINCT FROM OLD.approved_actor_context OR
    NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id OR
    NEW.approved_at IS DISTINCT FROM OLD.approved_at
  ) THEN
    RAISE EXCEPTION 'Outcome approval authority is immutable';
  END IF;
  IF NEW.approved_actor_context IS NOT NULL AND NEW.approved_at IS NULL THEN
    RAISE EXCEPTION 'Outcome approval authority requires an explicit approval';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "outcome_approval_authority_immutable" BEFORE UPDATE ON "outcome_job_setup_revisions"
FOR EACH ROW EXECUTE FUNCTION preserve_outcome_approval_authority();
