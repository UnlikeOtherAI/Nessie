-- Preserve approval history when the approver is erased; never replace its authority.
CREATE OR REPLACE FUNCTION preserve_outcome_approval_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.approved_at IS NOT NULL AND (
    NEW.approved_actor_context IS DISTINCT FROM OLD.approved_actor_context OR
    (NEW.approved_by_user_id IS DISTINCT FROM OLD.approved_by_user_id
      AND NOT (OLD.approved_by_user_id IS NOT NULL AND NEW.approved_by_user_id IS NULL)) OR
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
