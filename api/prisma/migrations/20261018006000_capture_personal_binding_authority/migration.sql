ALTER TABLE "agent_local_inference_bindings" ADD COLUMN "prepared_editor_uoa_identity" JSONB;

-- Legacy nulls remain unproved; only an explicit new selection captures an original.
CREATE FUNCTION protect_personal_binding_editor_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.prepared_editor_uoa_identity IS DISTINCT FROM OLD.prepared_editor_uoa_identity
    OR NEW.prepared_editor_user_id IS DISTINCT FROM OLD.prepared_editor_user_id
    OR NEW.prepared_editor_token_version IS DISTINCT FROM OLD.prepared_editor_token_version
    OR NEW.prepared_editor_uoa_subject IS DISTINCT FROM OLD.prepared_editor_uoa_subject
    OR NEW.prepared_editor_uoa_token_version IS DISTINCT FROM OLD.prepared_editor_uoa_token_version THEN
    RAISE EXCEPTION 'Prepared binding editor authority is immutable';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER protect_personal_binding_editor_authority
  BEFORE UPDATE ON "agent_local_inference_bindings"
  FOR EACH ROW EXECUTE FUNCTION protect_personal_binding_editor_authority();
