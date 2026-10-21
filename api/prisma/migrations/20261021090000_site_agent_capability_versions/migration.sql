-- Existing procedures have no verified definition version. Keep their provenance,
-- but do not reuse them until a person reviews and publishes current guidance.
ALTER TABLE "site_agent_procedures"
  ADD COLUMN "capability_fingerprint" VARCHAR(64),
  ADD CONSTRAINT "site_agent_procedures_capability_fingerprint_check"
    CHECK ("capability_fingerprint" IS NULL OR "capability_fingerprint" ~ '^[0-9a-f]{64}$');

ALTER TABLE "site_agent_page_observations"
  ADD COLUMN "capability_fingerprint" VARCHAR(64),
  ADD CONSTRAINT "site_agent_page_observations_capability_fingerprint_check"
    CHECK ("capability_fingerprint" IS NULL OR "capability_fingerprint" ~ '^[0-9a-f]{64}$');
