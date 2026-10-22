-- No legacy credential receives a human grant or inferred selected team.
ALTER TABLE "board_source_connections" ADD COLUMN "selected_team_id" UUID REFERENCES "teams"("id") ON DELETE RESTRICT,
  ADD COLUMN "current_authority_epoch_id" UUID;
DROP INDEX "board_source_connections_organization_id_owner_user_id_prov_key";
CREATE UNIQUE INDEX "board_source_connections_selected_account_key" ON "board_source_connections"
  ("organization_id", "selected_team_id", "owner_user_id", "provider", "external_account_id", "external_tenant_id");
CREATE UNIQUE INDEX "board_source_connections_current_authority_epoch_id_key" ON "board_source_connections"("current_authority_epoch_id");
CREATE TABLE "board_source_authority_epochs" (
  "id" UUID PRIMARY KEY, "revision" BIGSERIAL UNIQUE NOT NULL, "connection_id" UUID NOT NULL REFERENCES "board_source_connections"("id") ON DELETE CASCADE,
  "organization_id" UUID NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "team_id" UUID NOT NULL REFERENCES "teams"("id") ON DELETE RESTRICT,
  "owner_user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "authorizer_origin" JSONB NOT NULL, "access_token_ciphertext" TEXT NOT NULL,
  "refresh_token_ciphertext" TEXT, "expires_at" TIMESTAMP(3), "key_version" TEXT NOT NULL,
  "refresh_claim_id" UUID, "refresh_claim_expires_at" TIMESTAMP(3),
  "revoked_at" TIMESTAMP(3), "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "board_source_authority_epochs_connection_id_created_at_idx" ON "board_source_authority_epochs"("connection_id", "created_at");
ALTER TABLE "board_source_connections" ADD CONSTRAINT "board_source_connections_current_epoch_fkey"
  FOREIGN KEY ("current_authority_epoch_id") REFERENCES "board_source_authority_epochs"("id") ON DELETE RESTRICT;
ALTER TABLE "ticket_comment_publications" ADD COLUMN "connection_authority_epoch_id" UUID
  REFERENCES "board_source_authority_epochs"("id") ON DELETE RESTRICT;
CREATE FUNCTION preserve_board_source_authority_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.revision, NEW.connection_id, NEW.organization_id, NEW.team_id, NEW.owner_user_id, NEW.authorizer_origin, NEW.created_at)
    IS DISTINCT FROM
    (OLD.id, OLD.revision, OLD.connection_id, OLD.organization_id, OLD.team_id, OLD.owner_user_id, OLD.authorizer_origin, OLD.created_at)
  THEN RAISE EXCEPTION 'Board source original authority is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER board_source_authority_epoch_immutable BEFORE UPDATE ON "board_source_authority_epochs"
  FOR EACH ROW EXECUTE FUNCTION preserve_board_source_authority_epoch();
CREATE FUNCTION preserve_ticket_publication_connection_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.connection_authority_epoch_id IS DISTINCT FROM OLD.connection_authority_epoch_id
  THEN RAISE EXCEPTION 'Publication connection authority is immutable'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER ticket_publication_connection_epoch_immutable BEFORE UPDATE ON "ticket_comment_publications"
  FOR EACH ROW EXECUTE FUNCTION preserve_ticket_publication_connection_epoch();

CREATE FUNCTION fence_board_source_current_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE next_epoch board_source_authority_epochs%ROWTYPE;
BEGIN
  IF OLD.selected_team_id IS NOT NULL AND NEW.selected_team_id IS DISTINCT FROM OLD.selected_team_id
  THEN RAISE EXCEPTION 'Board source selected team is immutable'; END IF;
  IF NEW.current_authority_epoch_id IS DISTINCT FROM OLD.current_authority_epoch_id
    AND NEW.current_authority_epoch_id IS NOT NULL THEN
    SELECT * INTO next_epoch FROM board_source_authority_epochs WHERE id = NEW.current_authority_epoch_id;
    IF next_epoch.id IS NULL OR next_epoch.connection_id <> NEW.id
      OR next_epoch.organization_id <> NEW.organization_id OR next_epoch.team_id <> NEW.selected_team_id
      OR next_epoch.owner_user_id <> NEW.owner_user_id OR next_epoch.revoked_at IS NOT NULL
      OR next_epoch.revision <= COALESCE((SELECT revision FROM board_source_authority_epochs
        WHERE id = OLD.current_authority_epoch_id), 0)
    THEN RAISE EXCEPTION 'Board source epoch cannot be replaced by an earlier or foreign grant'; END IF;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER board_source_current_epoch_fence BEFORE UPDATE ON "board_source_connections"
  FOR EACH ROW EXECUTE FUNCTION fence_board_source_current_epoch();
