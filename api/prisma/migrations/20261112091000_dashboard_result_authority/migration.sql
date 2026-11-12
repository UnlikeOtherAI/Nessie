-- No backfill: creator IDs and provenance are not original authority receipts.
ALTER TABLE dashboard_source_materials ADD COLUMN authorizer_origin jsonb;
-- No backfill: current presentation cannot recover filters used by old snapshots.
ALTER TABLE dashboard_widget_snapshots ADD COLUMN presentation jsonb;

CREATE FUNCTION dashboard_static_original_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.authorizer_origin IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'static source material is immutable; import a new source';
  END IF;
  IF OLD.authorizer_origin IS NULL AND NEW.authorizer_origin IS NOT NULL THEN
    RAISE EXCEPTION 'legacy material cannot acquire a later original authority';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER dashboard_static_original_immutable BEFORE UPDATE ON dashboard_source_materials
FOR EACH ROW EXECUTE FUNCTION dashboard_static_original_immutable();
