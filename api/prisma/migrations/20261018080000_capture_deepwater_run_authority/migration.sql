-- Capture only new, actually admitted authorizers. Never infer historical proof.
ALTER TABLE "product_integration_runs" ADD COLUMN "authority_actor_context" JSONB;

CREATE FUNCTION preserve_deepwater_run_authority() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.authority_actor_context IS DISTINCT FROM NEW.authority_actor_context THEN
    RAISE EXCEPTION 'DeepWater run authority is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER product_integration_runs_immutable_authority
BEFORE UPDATE OF authority_actor_context ON product_integration_runs
FOR EACH ROW EXECUTE FUNCTION preserve_deepwater_run_authority();
