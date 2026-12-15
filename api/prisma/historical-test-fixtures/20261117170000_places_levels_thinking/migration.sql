-- Where models run becomes three alternative places (global, us, eu) with an
-- organisation default and a "require for every team" switch, and an agent on
-- the organisation's models gains Thinking relative to its level.
-- Rule: docs/standards/inference-model-availability.md.

CREATE TYPE "AgentThinking" AS ENUM ('quick', 'deep');

ALTER TABLE "agents" ADD COLUMN "thinking" "AgentThinking";

-- "Europe and United States" is removed. A stored value becomes European Union
-- only, which keeps the regional promise; the organisation's switch (the row's
-- lock) is left as it was.
UPDATE "scoped_settings"
   SET "value" = '"eu"'::jsonb
 WHERE "key" = 'inference.residency'
   AND "value" = '"eu_us"'::jsonb;

-- The plan's "eu_us" ladder has no place any more; the read side ignores it,
-- and this removes it from the stored value.
UPDATE "installation_settings"
   SET "value" = jsonb_set("value", '{ladders}', ("value"->'ladders') - 'eu_us')
 WHERE "key" = 'inference.modelTierPlan'
   AND "value" ? 'ladders'
   AND ("value"->'ladders') ? 'eu_us';
