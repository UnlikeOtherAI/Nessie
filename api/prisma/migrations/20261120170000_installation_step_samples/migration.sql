-- Legacy template samples were written without establishing the writer's team.
-- A new authorized designer run repopulates the installation-local store.
ALTER TABLE "workflow_installations"
  ADD COLUMN "step_samples" JSONB,
  ADD COLUMN "samples_captured_at" TIMESTAMP(3);
