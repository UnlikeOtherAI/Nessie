-- The drafts-only boundary (docs/standards/financial-boundary.md).
--
-- On the agent: one way, `none` -> `drafts_only`. On a run: written only when
-- another run started it, so the column is nullable and a replica from before
-- this migration, which never writes it, still produces a run that resolves
-- to its agent's boundary. The pending marker and the peer mailbox message
-- carry the boundary a run they stand for would have been created with.
CREATE TYPE "FinancialBoundary" AS ENUM ('none', 'drafts_only');

ALTER TABLE "agents"
  ADD COLUMN "financial_boundary" "FinancialBoundary" NOT NULL DEFAULT 'none';

ALTER TABLE "runs"
  ADD COLUMN "financial_boundary" "FinancialBoundary";

ALTER TABLE "run_thread_pending_messages"
  ADD COLUMN "financial_boundary" "FinancialBoundary";

ALTER TABLE "agent_mailbox_messages"
  ADD COLUMN "financial_boundary" "FinancialBoundary";

-- Nothing writes `none` over `drafts_only`: the one application writer
-- refuses it with FINANCIAL_BOUNDARY_PERMANENT, and this refuses it from any
-- other source too.
CREATE OR REPLACE FUNCTION "nessie_refuse_lowering_financial_boundary"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."financial_boundary" = 'drafts_only' AND NEW."financial_boundary" <> 'drafts_only' THEN
    RAISE EXCEPTION 'FINANCIAL_BOUNDARY_PERMANENT: an agent''s drafts-only boundary cannot be turned off'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "agents_financial_boundary_one_way"
BEFORE UPDATE OF "financial_boundary" ON "agents"
FOR EACH ROW
EXECUTE FUNCTION "nessie_refuse_lowering_financial_boundary"();
