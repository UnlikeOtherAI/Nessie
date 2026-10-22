-- Retirement of the current pointer cannot unbind historical source scope.
CREATE OR REPLACE FUNCTION enforce_dashboard_source_epoch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME = 'dashboard_source_authority_epochs' THEN
  IF TG_OP = 'UPDATE' AND NEW IS DISTINCT FROM OLD THEN RAISE EXCEPTION 'dashboard source epoch is immutable'; END IF;
  IF TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM dashboard_data_sources s WHERE s.id=NEW.source_id
   AND s.organization_id=NEW.organization_id AND s.team_id=NEW.team_id AND s.kind='http')
  THEN RAISE EXCEPTION 'dashboard source epoch scope mismatch'; END IF;
 ELSE
  IF EXISTS (SELECT 1 FROM dashboard_source_authority_epochs WHERE source_id=OLD.id) AND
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
