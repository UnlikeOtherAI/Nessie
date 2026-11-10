ALTER TABLE "agent_triggers" DROP CONSTRAINT "agent_triggers_scope_kind_chk";
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_scope_kind_chk"
  CHECK ("scope_kind" IS NULL OR "scope_kind" IN ('organization', 'comms_endpoint', 'board_source'));
