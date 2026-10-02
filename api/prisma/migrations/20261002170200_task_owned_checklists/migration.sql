-- Preserve all task-owned work and historical provenance while old replicas drain.
-- New checklist creation never reads or requires an agent template.
ALTER TABLE "task_checklists"
  ALTER COLUMN "source_template_id" DROP NOT NULL,
  ALTER COLUMN "source_template_version" DROP NOT NULL;
ALTER TABLE "task_checklist_steps" ALTER COLUMN "instructions" SET DEFAULT '';
