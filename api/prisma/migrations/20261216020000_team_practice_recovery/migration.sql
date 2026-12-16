-- Separate the persisted verdict from publication. A revision receives its own receipt.
ALTER TABLE team_practice_reviews
    ADD COLUMN claimed_at TIMESTAMPTZ(6),
    ADD COLUMN approved_binding TEXT,
    ADD COLUMN reviewed_tools TEXT[] NOT NULL DEFAULT '{}',
    DROP CONSTRAINT team_practice_reviews_decision_check,
    ADD CONSTRAINT team_practice_reviews_decision_check
      CHECK (decision IN ('pending','checking','approved','revise','private','share')),
    ADD CONSTRAINT team_practice_approval CHECK (decision <> 'approved' OR approved_binding IS NOT NULL);
UPDATE team_practice_reviews SET claimed_at = created_at WHERE decision IN ('checking','revise');

-- This key is for resubmission only. The publication hash still covers the exact entry.
CREATE FUNCTION practice_resubmission_key(entry JSONB) RETURNS BYTEA
LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT sha256(convert_to(jsonb_agg(btrim(regexp_replace(normalize(field, NFKC),
    '[[:space:]]+', ' ', 'g')) ORDER BY ordinal)::text, 'UTF8'))
  FROM jsonb_array_elements_text(jsonb_build_array(entry->'title', entry->'applicability', entry->'body')
    || (entry->'examples')) WITH ORDINALITY AS fields(field, ordinal)
$$;
CREATE UNIQUE INDEX team_practice_resubmission ON team_practice_reviews(team_id, practice_resubmission_key(draft));
