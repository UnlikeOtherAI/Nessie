-- The organisation model a run was resolved to (`RunOrganisationModelPinSchema`,
-- packages/schemas/src/run-organisation-model.ts): its tier under its team's
-- residency, the route and the effort. Written once at admission; a retry, a
-- resume and every physical continuation of the same work reuse it. Null for a
-- run on a person's own model, an approved profile route, and every run
-- admitted before this column.

-- AlterTable
ALTER TABLE "runs" ADD COLUMN "organisation_model_pin" JSONB;
