-- Existing metadata is held; no origin or numeric cap is invented for it.
ALTER TABLE "tool_group_evaluation_campaigns"
  ADD COLUMN "credit_budget_intent" JSONB,
  ADD COLUMN "funding_state" TEXT NOT NULL DEFAULT 'held',
  ADD COLUMN "funding_receipt" JSONB,
  ADD COLUMN "funding_failure_code" TEXT,
  ADD COLUMN "funding_preparation_id" UUID,
  ADD CONSTRAINT "tool_group_evaluation_campaigns_funding_state_check"
    CHECK ("funding_state" IN ('held', 'preparing', 'ready', 'unknown'));

-- Only preparation state can change. The human instruction and compiled plan stay frozen.
CREATE FUNCTION tool_group_campaign_plan_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['funding_state','funding_receipt','funding_failure_code','funding_preparation_id'])
      IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['funding_state','funding_receipt','funding_failure_code','funding_preparation_id']) THEN
    RAISE EXCEPTION 'An evaluation campaign plan and credit intent are immutable';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION tool_group_campaign_plan_immutable() FROM PUBLIC;
CREATE TRIGGER tool_group_campaign_plan_immutable BEFORE UPDATE ON "tool_group_evaluation_campaigns"
  FOR EACH ROW EXECUTE FUNCTION tool_group_campaign_plan_immutable();
