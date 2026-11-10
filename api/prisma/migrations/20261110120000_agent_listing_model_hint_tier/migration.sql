-- An Agent Store version's model hint records the tier the agent ran on
-- (`tier`) and no longer the simple-choices level (`tierLevel`), which
-- `20261110090000_model_tiers_and_residency` retired. The hint is read with a
-- strict schema, so every stored hint loses the key; a level becomes the tier
-- it migrated to there (1..5 → low..max) when the hint names no tier yet.
UPDATE "agent_listing_versions"
SET "config" = jsonb_set(
  "config",
  '{model}',
  CASE
    WHEN NOT (("config" -> 'model') ? 'tier')
      AND jsonb_typeof(("config" -> 'model') -> 'tierLevel') = 'number'
      AND (("config" -> 'model') ->> 'tierLevel') IN ('1', '2', '3', '4', '5')
    THEN (("config" -> 'model') - 'tierLevel'::text)
      || jsonb_build_object(
        'tier',
        (ARRAY['low', 'medium', 'high', 'xhigh', 'max'])[(("config" -> 'model') ->> 'tierLevel')::int]
      )
    ELSE ("config" -> 'model') - 'tierLevel'::text
  END
)
WHERE jsonb_typeof("config" -> 'model') = 'object'
  AND (("config" -> 'model') ? 'tierLevel');
