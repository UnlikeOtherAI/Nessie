-- A customer may delete a run or its thread content. The admission origin is
-- content-free financial evidence and must outlive that deletion.
ALTER TABLE run_billing_origins
  DROP CONSTRAINT IF EXISTS run_billing_origins_run_id_fkey;

CREATE FUNCTION refuse_run_billing_origin_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'A captured run billing origin cannot be deleted';
END;
$$;
REVOKE ALL ON FUNCTION refuse_run_billing_origin_delete() FROM PUBLIC;
CREATE TRIGGER run_billing_origin_retain
BEFORE DELETE ON run_billing_origins FOR EACH ROW
EXECUTE FUNCTION refuse_run_billing_origin_delete();
