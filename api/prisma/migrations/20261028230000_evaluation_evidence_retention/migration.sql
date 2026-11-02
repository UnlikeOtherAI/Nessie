-- Content may be deleted; its content-free financial observation remains immutable.
-- The trusted append transaction locks and validates the exact owned live parent.
-- No new reconciliation is admitted once that content has been deleted.
ALTER TABLE "tool_group_evaluation_usage_evidence"
  DROP CONSTRAINT "tool_group_evaluation_usage_evidence_legacy_fkey",
  DROP CONSTRAINT "tool_group_evaluation_usage_evidence_attempt_fkey";
