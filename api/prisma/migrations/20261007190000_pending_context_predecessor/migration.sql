-- A genuine unexecuted reply may adopt its atomically claimed predecessor's
-- immutable pins. Ordinary queued settings remain immutable in every other case.
CREATE OR REPLACE FUNCTION refuse_run_context_policy_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.context_strategy IS NOT NULL AND NEW.context_strategy IS DISTINCT FROM OLD.context_strategy)
    OR (OLD.context_policy_revision IS NOT NULL
      AND NEW.context_policy_revision IS DISTINCT FROM OLD.context_policy_revision) THEN
    IF NOT (
      OLD.status = 'pending' AND NEW.status = 'pending'
      AND OLD.continuation_of_run_id IS NULL AND NEW.continuation_of_run_id IS NOT NULL
      AND OLD.context_view IS NULL AND OLD.context_view_revision = 0
      AND OLD.goal_budget_state IS NULL AND OLD.goal_budget_root_run_id IS NULL
      AND OLD.goal_owner_kind IS NULL AND OLD.goal_owner_id IS NULL
      AND OLD.delegation_invocation_id IS NULL AND OLD.delegation_root_run_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM run_context_evidence WHERE run_id = OLD.id)
      AND NOT EXISTS (SELECT 1 FROM run_tool_effects WHERE run_id = OLD.id)
      AND NOT EXISTS (SELECT 1 FROM tool_calls WHERE run_id = OLD.id)
      AND NOT EXISTS (SELECT 1 FROM token_ledger_events WHERE run_id = OLD.id)
      AND EXISTS (
        SELECT 1 FROM runs predecessor JOIN run_checkpoints checkpoint ON checkpoint.run_id = predecessor.id
        WHERE predecessor.id = NEW.continuation_of_run_id AND checkpoint.consumed_by_run_id = NEW.id
          AND predecessor.agent_id = NEW.agent_id AND predecessor.thread_id = NEW.thread_id
          AND predecessor.principal_user_id IS NOT DISTINCT FROM NEW.principal_user_id
          AND predecessor.reply_root_message_id IS NOT DISTINCT FROM NEW.reply_root_message_id
          AND predecessor.context_strategy = NEW.context_strategy
          AND predecessor.context_policy_revision = NEW.context_policy_revision
          AND NEW.goal_budget_root_run_id = COALESCE(predecessor.goal_budget_root_run_id,
            predecessor.delegation_root_run_id, predecessor.id)
      )
    ) THEN RAISE EXCEPTION 'Admitted run context policy is immutable'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
