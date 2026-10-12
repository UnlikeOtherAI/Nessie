-- Ledger collapsed its Google connectors into one service id, `gemini`, which
-- now also serves Google's OpenAI-compatible wire (`/v1/gemini/chat/completions`
-- and `/v1/gemini/embeddings`, bodies unchanged). `gemini-openai` is retired
-- with no alias. A Ledger service id Nessie stores IS the `/v1/:serviceId`
-- segment its inference calls address (`resolveLedgerServiceBaseUrl`), so every
-- live selector still naming `gemini-openai` would fail once Ledger drops it.
--
-- Live selectors only, as in 20260922080000_rename_qwen_provider_to_alibaba:
-- `token_ledger_events.provider` and the `gemini-openai` pricing rows are
-- history and keep the name the spend was recorded and priced under.
-- `inference_models.capability_snapshot_json` is not read by any dispatch path
-- and is left alone.

-- Agent selections, private built-in grants, budget degrade targets and the
-- cloud route a run (and every continuation of it) is pinned to.
UPDATE "agents"
   SET "provider" = 'gemini'
 WHERE "provider" = 'gemini-openai';

UPDATE "model_subscription_agent_grants"
   SET "provider" = 'gemini'
 WHERE "provider" = 'gemini-openai';

UPDATE "budgets"
   SET "degrade_provider" = 'gemini'
 WHERE "degrade_provider" = 'gemini-openai';

UPDATE "runs"
   SET "outcome_model_provider" = 'gemini'
 WHERE "outcome_model_provider" = 'gemini-openai';

-- Team availability is unique per (team, provider, model). Ledger listed both
-- ids for chat once it widened `gemini`, so a team may already hold a decision
-- for the same model under each; the more recent decision stands.
UPDATE "team_inference_model_availability" AS kept
   SET "enabled" = old."enabled",
       "updated_by_actor_id" = old."updated_by_actor_id",
       "updated_at" = old."updated_at"
  FROM "team_inference_model_availability" AS old
 WHERE old."provider" = 'gemini-openai'
   AND kept."provider" = 'gemini'
   AND kept."team_id" = old."team_id"
   AND kept."model" = old."model"
   AND old."updated_at" > kept."updated_at";

DELETE FROM "team_inference_model_availability" AS old
 USING "team_inference_model_availability" AS kept
 WHERE old."provider" = 'gemini-openai'
   AND kept."provider" = 'gemini'
   AND kept."team_id" = old."team_id"
   AND kept."model" = old."model";

UPDATE "team_inference_model_availability"
   SET "provider" = 'gemini'
 WHERE "provider" = 'gemini-openai';

-- Organisation availability and control-plane providers: the container row
-- carries the service id and its models hang off it. Where the organisation
-- has no `gemini` container the `gemini-openai` one is simply renamed. Where it
-- already has one, the models move into that container (unique per provider
-- and model): on a collision the more recent decision stands, and the rest of
-- the old container stays behind, inert once Ledger stops listing the id.
WITH target AS (
  SELECT DISTINCT ON ("organization_id") "organization_id", "id"
    FROM "inference_providers"
   WHERE "provider_key" = 'gemini'
   ORDER BY "organization_id", "created_at", "id"
), newest_old AS (
  SELECT DISTINCT ON (m."organization_id", m."model")
         m."organization_id", m."model", m."enabled", m."updated_by_actor_id", m."updated_at"
    FROM "inference_models" AS m
    JOIN "inference_providers" AS p ON p."id" = m."provider_id"
   WHERE p."provider_key" = 'gemini-openai'
   ORDER BY m."organization_id", m."model", m."updated_at" DESC, m."id"
)
UPDATE "inference_models" AS kept
   SET "enabled" = old."enabled",
       "updated_by_actor_id" = old."updated_by_actor_id",
       "updated_at" = old."updated_at"
  FROM newest_old AS old, target
 WHERE target."organization_id" = old."organization_id"
   AND kept."provider_id" = target."id"
   AND kept."model" = old."model"
   AND old."updated_at" > kept."updated_at";

WITH target AS (
  SELECT DISTINCT ON ("organization_id") "organization_id", "id"
    FROM "inference_providers"
   WHERE "provider_key" = 'gemini'
   ORDER BY "organization_id", "created_at", "id"
), movable AS (
  SELECT DISTINCT ON (m."organization_id", m."model") m."id", target."id" AS "target_id"
    FROM "inference_models" AS m
    JOIN "inference_providers" AS p ON p."id" = m."provider_id"
    JOIN target ON target."organization_id" = p."organization_id"
   WHERE p."provider_key" = 'gemini-openai'
     AND NOT EXISTS (
       SELECT 1 FROM "inference_models" AS existing
        WHERE existing."provider_id" = target."id"
          AND existing."model" = m."model"
     )
   ORDER BY m."organization_id", m."model", m."updated_at" DESC, m."id"
)
UPDATE "inference_models" AS m
   SET "provider_id" = movable."target_id"
  FROM movable
 WHERE m."id" = movable."id";

UPDATE "inference_providers" AS p
   SET "provider_key" = 'gemini'
 WHERE p."provider_key" = 'gemini-openai'
   AND NOT EXISTS (
     SELECT 1 FROM "inference_providers" AS other
      WHERE other."organization_id" = p."organization_id"
        AND other."provider_key" = 'gemini'
   );

-- Simple model choices (`inference.modelTiers`) at installation, organisation
-- and team level: each level names one Ledger pair.
UPDATE "installation_settings"
   SET "value" = jsonb_set("value", '{tiers}', (
     SELECT jsonb_agg(
              CASE WHEN tier->>'provider' = 'gemini-openai'
                   THEN jsonb_set(tier, '{provider}', '"gemini"') ELSE tier END
              ORDER BY ord)
       FROM jsonb_array_elements("value"->'tiers') WITH ORDINALITY AS t(tier, ord)))
 WHERE "key" = 'inference.modelTiers'
   AND jsonb_typeof("value"->'tiers') = 'array'
   AND jsonb_path_exists("value", '$.tiers[*] ? (@.provider == "gemini-openai")');

UPDATE "scoped_settings"
   SET "value" = jsonb_set("value", '{tiers}', (
     SELECT jsonb_agg(
              CASE WHEN tier->>'provider' = 'gemini-openai'
                   THEN jsonb_set(tier, '{provider}', '"gemini"') ELSE tier END
              ORDER BY ord)
       FROM jsonb_array_elements("value"->'tiers') WITH ORDINALITY AS t(tier, ord)))
 WHERE "key" = 'inference.modelTiers'
   AND jsonb_typeof("value"->'tiers') = 'array'
   AND jsonb_path_exists("value", '$.tiers[*] ? (@.provider == "gemini-openai")');

-- Routing profile stages, live and in their published revisions. A revision is
-- normally never rewritten, but an outcome job pinned to one dispatches its
-- stages as written: the stage still names the same Google model over the same
-- wire, only at Ledger's new address, and the old address stops existing.
UPDATE "inference_routing_profiles"
   SET "route_graph_json" = jsonb_set("route_graph_json", '{stages}', (
     SELECT jsonb_agg(
              CASE WHEN stage->>'provider' = 'gemini-openai'
                   THEN jsonb_set(stage, '{provider}', '"gemini"') ELSE stage END
              ORDER BY ord)
       FROM jsonb_array_elements("route_graph_json"->'stages') WITH ORDINALITY AS s(stage, ord)))
 WHERE jsonb_typeof("route_graph_json"->'stages') = 'array'
   AND jsonb_path_exists("route_graph_json", '$.stages[*] ? (@.provider == "gemini-openai")');

UPDATE "inference_routing_profile_revisions"
   SET "snapshot" = jsonb_set("snapshot", '{routeGraph,stages}', (
     SELECT jsonb_agg(
              CASE WHEN stage->>'provider' = 'gemini-openai'
                   THEN jsonb_set(stage, '{provider}', '"gemini"') ELSE stage END
              ORDER BY ord)
       FROM jsonb_array_elements("snapshot"->'routeGraph'->'stages') WITH ORDINALITY AS s(stage, ord)))
 WHERE jsonb_typeof("snapshot"->'routeGraph'->'stages') = 'array'
   AND jsonb_path_exists("snapshot", '$.routeGraph.stages[*] ? (@.provider == "gemini-openai")');

-- Admitted work that has not dispatched yet: a temporary worker's cloud model
-- snapshot, and a task set's Ledger processor together with its pin (the
-- worker blocks the set if the two stop matching).
UPDATE "agent_delegations"
   SET "worker_assignment" = jsonb_set("worker_assignment", '{model,provider}', '"gemini"')
 WHERE "worker_assignment"->'model'->>'lane' = 'cloud'
   AND "worker_assignment"->'model'->>'provider' = 'gemini-openai';

UPDATE "task_sets"
   SET "processor" = jsonb_set("processor", '{provider}', '"gemini"')
 WHERE "processor"->>'provider' = 'gemini-openai';

UPDATE "task_sets"
   SET "processor_pin" = jsonb_set("processor_pin", '{provider}', '"gemini"')
 WHERE "processor_pin"->>'kind' = 'ledger'
   AND "processor_pin"->>'provider' = 'gemini-openai';

-- An owner's own price for a `gemini-openai` model keeps applying to the same
-- model under `gemini`: it replaces the published `provider-default` estimate
-- there, as the pricing sync itself never overrides an owner's price. The old
-- rows stay, still pricing the usage recorded under the old id.
UPDATE "model_pricing_profiles" AS published
   SET "effective_to" = now(),
       "updated_at" = now()
  FROM "model_pricing_profiles" AS owned
 WHERE owned."provider" = 'gemini-openai'
   AND owned."effective_to" IS NULL
   AND owned."source" <> 'provider-default'
   AND published."organization_id" = owned."organization_id"
   AND published."provider" = 'gemini'
   AND published."model_pattern" = owned."model_pattern"
   AND published."effective_to" IS NULL
   AND published."source" = 'provider-default';

INSERT INTO "model_pricing_profiles" (
  "id", "organization_id", "provider", "model_pattern", "currency", "source",
  "input_per_million", "output_per_million", "cached_input_per_million",
  "cached_output_per_million", "cache_read_per_million", "cache_write_per_million",
  "effective_from", "effective_to", "created_at", "updated_at"
)
SELECT gen_random_uuid(), owned."organization_id", 'gemini', owned."model_pattern", owned."currency", owned."source",
       owned."input_per_million", owned."output_per_million", owned."cached_input_per_million",
       owned."cached_output_per_million", owned."cache_read_per_million", owned."cache_write_per_million",
       now(), NULL, now(), now()
  FROM "model_pricing_profiles" AS owned
 WHERE owned."provider" = 'gemini-openai'
   AND owned."effective_to" IS NULL
   AND owned."source" <> 'provider-default'
   AND NOT EXISTS (
     SELECT 1 FROM "model_pricing_profiles" AS active
      WHERE active."organization_id" = owned."organization_id"
        AND active."provider" = 'gemini'
        AND active."model_pattern" = owned."model_pattern"
        AND active."effective_to" IS NULL
   );
