CREATE FUNCTION preserve_board_source_grant_lineage() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'board_source_connections' THEN
    IF OLD.current_authority_epoch_id IS NOT NULL AND (
      NEW.current_authority_epoch_id IS NULL OR
      (NEW.organization_id, NEW.owner_user_id, NEW.provider, NEW.external_account_id, NEW.external_tenant_id)
        IS DISTINCT FROM
      (OLD.organization_id, OLD.owner_user_id, OLD.provider, OLD.external_account_id, OLD.external_tenant_id))
    THEN RAISE EXCEPTION 'Established board connection identity cannot be cleared or replaced'; END IF;
  ELSE
    IF OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at
    THEN RAISE EXCEPTION 'Board source epoch revocation is permanent'; END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER board_source_connection_lineage BEFORE UPDATE ON "board_source_connections"
  FOR EACH ROW EXECUTE FUNCTION preserve_board_source_grant_lineage();
CREATE TRIGGER board_source_epoch_revocation BEFORE UPDATE ON "board_source_authority_epochs"
  FOR EACH ROW EXECUTE FUNCTION preserve_board_source_grant_lineage();
