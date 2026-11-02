-- Legacy sources deliberately receive no authority. Explicit save/credential entry is required.
CREATE TABLE dashboard_source_authority_epochs (
 id uuid PRIMARY KEY, revision bigserial UNIQUE NOT NULL,
 source_id uuid NOT NULL REFERENCES dashboard_data_sources(id) ON DELETE CASCADE,
 organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 team_id uuid NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
 authorizer_origin jsonb NOT NULL, configuration_digest text NOT NULL,
 credential_ref text, credential_mode text, credential_header text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dashboard_source_authority_epochs_source_id_revision_idx ON dashboard_source_authority_epochs(source_id,revision);
ALTER TABLE dashboard_data_sources ADD COLUMN current_authority_epoch_id uuid UNIQUE
 REFERENCES dashboard_source_authority_epochs(id) ON DELETE RESTRICT,
 ADD COLUMN refresh_attempt_id uuid;
ALTER TABLE dashboard_datasets ADD COLUMN authority_epoch_id uuid REFERENCES dashboard_source_authority_epochs(id) ON DELETE RESTRICT;
CREATE FUNCTION enforce_dashboard_source_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME = 'dashboard_source_authority_epochs' THEN
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'dashboard source epoch is immutable'; END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM dashboard_data_sources s WHERE s.id=NEW.source_id
   AND s.organization_id=NEW.organization_id AND s.team_id=NEW.team_id AND s.kind='http')
  THEN RAISE EXCEPTION 'dashboard source epoch scope mismatch'; END IF;
 ELSE
  IF OLD.current_authority_epoch_id IS NOT NULL AND
   (NEW.organization_id,NEW.team_id,NEW.kind) IS DISTINCT FROM (OLD.organization_id,OLD.team_id,OLD.kind)
   THEN RAISE EXCEPTION 'dashboard source scope is immutable'; END IF;
  IF NEW.current_authority_epoch_id IS DISTINCT FROM OLD.current_authority_epoch_id
   AND NEW.current_authority_epoch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM dashboard_source_authority_epochs e WHERE e.id=NEW.current_authority_epoch_id
     AND e.source_id=NEW.id AND e.organization_id=NEW.organization_id AND e.team_id=NEW.team_id
     AND e.revision = (SELECT max(revision) FROM dashboard_source_authority_epochs WHERE source_id=NEW.id))
   THEN RAISE EXCEPTION 'dashboard source epoch pointer mismatch'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dashboard_source_epoch_immutable BEFORE INSERT OR UPDATE ON dashboard_source_authority_epochs
 FOR EACH ROW EXECUTE FUNCTION enforce_dashboard_source_epoch();
CREATE TRIGGER dashboard_source_epoch_pointer BEFORE UPDATE ON dashboard_data_sources
 FOR EACH ROW EXECUTE FUNCTION enforce_dashboard_source_epoch();

CREATE FUNCTION enforce_dashboard_dataset_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' AND (NEW.source_id,NEW.authority_epoch_id) IS DISTINCT FROM
  (OLD.source_id,OLD.authority_epoch_id) THEN RAISE EXCEPTION 'dataset authority is immutable'; END IF;
 IF NEW.authority_epoch_id IS NOT NULL AND NOT EXISTS
  (SELECT 1 FROM dashboard_source_authority_epochs e WHERE e.id=NEW.authority_epoch_id
   AND e.source_id=NEW.source_id AND e.organization_id=NEW.organization_id)
 THEN RAISE EXCEPTION 'dataset authority scope mismatch'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dashboard_dataset_epoch BEFORE INSERT OR UPDATE ON dashboard_datasets
 FOR EACH ROW EXECUTE FUNCTION enforce_dashboard_dataset_epoch();
