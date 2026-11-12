-- Historical operations cannot acquire a replay guarantee after dispatch.
ALTER TABLE uoa_provisioning_operations ADD COLUMN recovery_origin JSONB;

CREATE FUNCTION retain_uoa_provisioning_origin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.recovery_origin IS DISTINCT FROM NEW.recovery_origin
    OR OLD.request_digest IS DISTINCT FROM NEW.request_digest
    OR OLD.idempotency_key IS DISTINCT FROM NEW.idempotency_key
    OR OLD.organization_id IS DISTINCT FROM NEW.organization_id
    OR OLD.user_id IS DISTINCT FROM NEW.user_id OR OLD.action IS DISTINCT FROM NEW.action
  THEN RAISE EXCEPTION 'Provisioning origin is immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER uoa_provisioning_origin_immutable BEFORE UPDATE ON uoa_provisioning_operations
FOR EACH ROW EXECUTE FUNCTION retain_uoa_provisioning_origin();
