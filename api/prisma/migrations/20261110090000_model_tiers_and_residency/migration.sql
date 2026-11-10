-- Model tiers and residency (packages/schemas/src/model-tier-plan.ts).
--
-- The instance operator maps six fixed tiers to models per residency; an
-- organisation chooses only a residency, which a team may narrow; an agent on
-- the organisation's models stores a tier, never a model. This migration adds
-- the tier columns and converts every pre-tier setting:
--
--   a. every agent gets a tier: the level of the simple-choices ladder in force
--      for it whose model it runs, else the tier named like its effort;
--   b. an agent on the organisation's models loses its provider/model pair;
--   c. a built-in's private Ledger choice becomes a private tier choice;
--   d. a team's translation model becomes a translation tier;
--   e. the installation's old default ladder seeds the plan's Anywhere ladder;
--   f. hosting regions become a residency;
--   g. the old simple-choices rows go.
--
-- Stored JSON is read defensively throughout: a malformed settings value is
-- treated as absent, never cast, so no row can fail the migration.

-- CreateEnum
CREATE TYPE "AgentModelTier" AS ENUM ('low', 'medium', 'high', 'xhigh', 'max', 'ultra');

-- AlterTable
ALTER TABLE "agents" ADD COLUMN "model_tier" "AgentModelTier" NOT NULL DEFAULT 'medium';

-- AlterTable
ALTER TABLE "model_subscription_agent_grants"
  ADD COLUMN "model_tier" "AgentModelTier",
  ALTER COLUMN "provider" DROP NOT NULL,
  ALTER COLUMN "model" DROP NOT NULL;

-- AlterTable
ALTER TABLE "comms_translation_policies" ADD COLUMN "model_tier" "AgentModelTier";

-- ─── The simple-choices ladders that were in force ─────────────────────────
--
-- One row per ladder: the installation's (`installation_settings`) and each
-- organisation's and team's own (`scoped_settings`, newest row per level, as
-- the resolver read them). `is_ladder` is false for a lock-only or malformed
-- value, which then sets nothing.

CREATE TEMP TABLE "tier_migration_ladders" AS
SELECT
  row_number() OVER () AS "ladder_id",
  ladder."source",
  ladder."organization_id",
  ladder."team_id",
  ladder."locked",
  COALESCE(jsonb_typeof(ladder."value") = 'object' AND jsonb_typeof(ladder."value" -> 'tiers') = 'array', false)
    AS "is_ladder",
  ladder."value"
FROM (
  SELECT 'installation'::text AS "source", NULL::uuid AS "organization_id", NULL::uuid AS "team_id",
    s."locked", s."value"
  FROM "installation_settings" s
  WHERE s."key" = 'inference.modelTiers'
  UNION ALL
  (
    SELECT DISTINCT ON (s."organization_id", s."scope", s."team_id")
      s."scope"::text, s."organization_id", s."team_id", s."locked", s."value"
    FROM "scoped_settings" s
    WHERE s."key" = 'inference.modelTiers'
      AND s."user_id" IS NULL
      AND s."scope"::text IN ('organization', 'team')
    ORDER BY s."organization_id", s."scope", s."team_id", s."updated_at" DESC, s."id" DESC
  )
) ladder;

-- Each ladder's levels 1..5 with the pair each names; anything that is not a
-- well-formed level is skipped.
CREATE TEMP TABLE "tier_migration_levels" AS
SELECT l."ladder_id", level."level"::int AS "level", level."provider", level."model"
FROM "tier_migration_ladders" l
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN jsonb_typeof(e -> 'level') = 'number' THEN (e ->> 'level')::numeric END AS "level",
    CASE WHEN jsonb_typeof(e -> 'provider') = 'string' THEN e ->> 'provider' END AS "provider",
    CASE WHEN jsonb_typeof(e -> 'model') = 'string' THEN e ->> 'model' END AS "model"
  FROM jsonb_array_elements(CASE WHEN l."is_ladder" THEN l."value" -> 'tiers' ELSE '[]'::jsonb END) e
) level
WHERE level."level" IN (1, 2, 3, 4, 5)
  AND level."provider" IS NOT NULL AND level."provider" <> ''
  AND level."model" IS NOT NULL AND level."model" <> '';

-- Every (organisation, team) something below is converted for.
CREATE TEMP TABLE "tier_migration_targets" AS
SELECT DISTINCT a."organization_id", a."team_id"
FROM "agents" a
UNION
SELECT DISTINCT g."organization_id", a."team_id"
FROM "model_subscription_agent_grants" g
JOIN "agents" a ON a."id" = g."agent_id"
UNION
SELECT DISTINCT p."organization_id", t."id"
FROM "comms_translation_policies" c
JOIN "teams" t ON t."id" = c."team_id"
JOIN "projects" p ON p."id" = t."project_id";

-- The ladder in force at each target, as `composeModelTierCascade` chose it:
-- an installation lock answers for everybody; an organisation lock stops the
-- walk at the organisation; otherwise the team's own ladder, then the
-- organisation's, then the installation's.
CREATE TEMP TABLE "tier_migration_target_ladders" AS
SELECT
  t."organization_id",
  t."team_id",
  CASE
    WHEN COALESCE(inst."locked", false) THEN inst."ladder_id"
    WHEN COALESCE(org."locked", false) THEN CASE WHEN org."is_ladder" THEN org."ladder_id" ELSE inst."ladder_id" END
    WHEN COALESCE(team."is_ladder", false) THEN team."ladder_id"
    WHEN COALESCE(org."is_ladder", false) THEN org."ladder_id"
    ELSE inst."ladder_id"
  END AS "ladder_id"
FROM "tier_migration_targets" t
LEFT JOIN "tier_migration_ladders" inst ON inst."source" = 'installation'
LEFT JOIN "tier_migration_ladders" org
  ON org."source" = 'organization' AND org."organization_id" = t."organization_id"
LEFT JOIN "tier_migration_ladders" team
  ON team."source" = 'team' AND team."organization_id" = t."organization_id" AND team."team_id" = t."team_id";

-- The tier a pair held at a target: level 1..5 → low..max, the lowest level
-- when (malformed) a ladder named the pair twice.
CREATE TEMP TABLE "tier_migration_matches" AS
SELECT
  tl."organization_id",
  tl."team_id",
  lv."provider",
  lv."model",
  ((ARRAY['low', 'medium', 'high', 'xhigh', 'max'])[min(lv."level")])::"AgentModelTier" AS "model_tier"
FROM "tier_migration_target_ladders" tl
JOIN "tier_migration_levels" lv ON lv."ladder_id" = tl."ladder_id"
GROUP BY tl."organization_id", tl."team_id", lv."provider", lv."model";

-- ─── a. Every agent gets a tier ─────────────────────────────────────────────

UPDATE "agents" a
SET "model_tier" = COALESCE(
  (
    SELECT m."model_tier"
    FROM "tier_migration_matches" m
    WHERE m."organization_id" IS NOT DISTINCT FROM a."organization_id"
      AND m."team_id" IS NOT DISTINCT FROM a."team_id"
      AND m."provider" = a."provider"
      AND m."model" = a."model"
  ),
  CASE a."effort"::text
    WHEN 'none' THEN 'low'
    WHEN 'low' THEN 'low'
    WHEN 'medium' THEN 'medium'
    WHEN 'high' THEN 'high'
    WHEN 'xhigh' THEN 'xhigh'
    WHEN 'max' THEN 'max'
    ELSE 'medium'
  END::"AgentModelTier"
);

-- ─── b. Agents on the organisation's models lose their pair ────────────────
--
-- A person's own model is any of (`isOrganisationModelLane` in
-- packages/team-admin/src/model-lanes.ts is the same predicate):
--   - a personal subscription: `model_subscription_id` set, or a provider in
--     the `subscription/` namespace (`looksLikeSubscriptionProviderColumn`);
--   - a model on the person's computer: `local_inference_binding_id` set, or a
--     provider in the `local/` (Ollama) or `executor/` (a signed-in plan on
--     their Nessie Computer) namespace.
-- A `/` is illegal in a Ledger service id, so those namespaces never collide
-- with an organisation-paid pair. Everything else is the organisation's.

UPDATE "agents"
SET "provider" = NULL, "model" = NULL
WHERE ("provider" IS NOT NULL OR "model" IS NOT NULL)
  AND "model_subscription_id" IS NULL
  AND "local_inference_binding_id" IS NULL
  AND (
    "provider" IS NULL
    OR NOT (
      btrim("provider") LIKE 'subscription/%'
      OR btrim("provider") LIKE 'local/%'
      OR btrim("provider") LIKE 'executor/%'
    )
  );

-- ─── c. A built-in's private Ledger choice becomes a private tier choice ───

UPDATE "model_subscription_agent_grants" g
SET
  "model_tier" = COALESCE(
    (
      SELECT m."model_tier"
      FROM "agents" a
      JOIN "tier_migration_matches" m
        ON m."organization_id" = g."organization_id"
        AND m."team_id" IS NOT DISTINCT FROM a."team_id"
        AND m."provider" = g."provider"
        AND m."model" = g."model"
      WHERE a."id" = g."agent_id"
    ),
    'medium'::"AgentModelTier"
  ),
  "provider" = NULL,
  "model" = NULL
WHERE g."subscription_id" IS NULL
  AND g."local_inference_binding_id" IS NULL
  AND NOT (
    btrim(g."provider") LIKE 'subscription/%'
    OR btrim(g."provider") LIKE 'local/%'
    OR btrim(g."provider") LIKE 'executor/%'
  );

-- A row is a tier on the organisation's models or a named model of the
-- person's own, never both and never neither.
ALTER TABLE "model_subscription_agent_grants" ADD CONSTRAINT "model_subscription_agent_grants_choice_chk" CHECK (
  ("model_tier" IS NOT NULL AND "provider" IS NULL AND "model" IS NULL
    AND "subscription_id" IS NULL AND "local_inference_binding_id" IS NULL)
  OR ("model_tier" IS NULL AND "provider" IS NOT NULL AND "model" IS NOT NULL)
);

-- ─── d. A team's translation model becomes a translation tier ──────────────

UPDATE "comms_translation_policies" c
SET
  "model_tier" = COALESCE(
    (
      SELECT m."model_tier"
      FROM "teams" t
      JOIN "projects" p ON p."id" = t."project_id"
      JOIN "tier_migration_matches" m
        ON m."organization_id" = p."organization_id"
        AND m."team_id" = t."id"
        AND m."provider" = c."provider"
        AND m."model" = c."model"
      WHERE t."id" = c."team_id"
    ),
    'low'::"AgentModelTier"
  ),
  "provider" = NULL,
  "model" = NULL
WHERE c."provider" IS NOT NULL OR c."model" IS NOT NULL;

-- ─── e. The installation's old default ladder seeds the plan ───────────────
--
-- Only the Anywhere ladder is carried over; the two narrower residencies keep
-- the built-in ladder (an absent ladder in the stored plan). Every tier runs
-- at Medium effort. The reference amount and the conversion are kept when
-- they are well-formed numbers in range, else the defaults.

INSERT INTO "installation_settings" ("key", "value", "locked", "updated_by_user_id", "created_at", "updated_at")
SELECT
  'inference.modelTierPlan',
  jsonb_build_object(
    'ladders', jsonb_build_object('global', ladder."global"),
    'referenceCredits', CASE WHEN jsonb_typeof(s."value" -> 'referenceCredits') = 'number' THEN
      CASE WHEN (s."value" ->> 'referenceCredits')::numeric = trunc((s."value" ->> 'referenceCredits')::numeric)
        AND (s."value" ->> 'referenceCredits')::numeric BETWEEN 100 AND 10000000
      THEN s."value" -> 'referenceCredits' ELSE '1000'::jsonb END
      ELSE '1000'::jsonb
    END,
    'creditsPerUsd', CASE WHEN jsonb_typeof(s."value" -> 'creditsPerUsd') = 'number' THEN
      CASE WHEN (s."value" ->> 'creditsPerUsd')::numeric = trunc((s."value" ->> 'creditsPerUsd')::numeric)
        AND (s."value" ->> 'creditsPerUsd')::numeric BETWEEN 1 AND 1000000
      THEN s."value" -> 'creditsPerUsd' ELSE 'null'::jsonb END
      ELSE 'null'::jsonb
    END
  ),
  false,
  s."updated_by_user_id",
  now(),
  now()
FROM "installation_settings" s
JOIN "tier_migration_ladders" l ON l."source" = 'installation'
CROSS JOIN LATERAL (
  SELECT jsonb_agg(
    jsonb_build_object(
      'tier', (ARRAY['low', 'medium', 'high', 'xhigh', 'max'])[lv."level"],
      'provider', lv."provider",
      'model', lv."model",
      'effort', 'medium'
    )
    ORDER BY lv."level"
  ) AS "global"
  FROM (
    SELECT DISTINCT ON (v."level") v."level", v."provider", v."model"
    FROM "tier_migration_levels" v
    WHERE v."ladder_id" = l."ladder_id"
    ORDER BY v."level", v."provider", v."model"
  ) lv
) ladder
WHERE s."key" = 'inference.modelTiers'
  AND ladder."global" IS NOT NULL
ON CONFLICT ("key") DO NOTHING;

-- ─── f. Hosting regions become a residency ─────────────────────────────────
--
-- `residencyForHostingRegions`: a list with China admits every host (global);
-- else one with the United States is eu_us; else eu (an empty list allowed no
-- known host at all, so the narrowest). A value that is not a list meant all
-- three regions, so global; a lock-only row (NULL) stays lock-only. The newest
-- row per level is kept and re-keyed in place; a personal row is meaningless
-- and goes with the rest.

WITH "newest" AS (
  SELECT DISTINCT ON (s."organization_id", s."scope", s."team_id") s."id"
  FROM "scoped_settings" s
  WHERE s."key" = 'inference.hostingRegions'
    AND s."user_id" IS NULL
    AND s."scope"::text IN ('organization', 'team')
  ORDER BY s."organization_id", s."scope", s."team_id", s."updated_at" DESC, s."id" DESC
)
DELETE FROM "scoped_settings" s
WHERE s."key" = 'inference.hostingRegions'
  AND s."id" NOT IN (SELECT "id" FROM "newest");

UPDATE "scoped_settings" s
SET
  "key" = 'inference.residency',
  "value" = CASE
    WHEN s."value" IS NULL OR jsonb_typeof(s."value") = 'null' THEN NULL
    WHEN jsonb_typeof(s."value") <> 'array' THEN '"global"'::jsonb
    WHEN s."value" @> '["cn"]'::jsonb THEN '"global"'::jsonb
    WHEN s."value" @> '["us"]'::jsonb THEN '"eu_us"'::jsonb
    ELSE '"eu"'::jsonb
  END
WHERE s."key" = 'inference.hostingRegions';

-- ─── g. The old simple-choices rows go ─────────────────────────────────────

DELETE FROM "scoped_settings" WHERE "key" = 'inference.modelTiers';
DELETE FROM "installation_settings" WHERE "key" = 'inference.modelTiers';

DROP TABLE "tier_migration_matches";
DROP TABLE "tier_migration_target_ladders";
DROP TABLE "tier_migration_targets";
DROP TABLE "tier_migration_levels";
DROP TABLE "tier_migration_ladders";
