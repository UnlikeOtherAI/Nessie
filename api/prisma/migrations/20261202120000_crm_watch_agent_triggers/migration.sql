ALTER TABLE "agent_triggers" ADD COLUMN "crm_watch_id" UUID;
CREATE UNIQUE INDEX "agent_triggers_crm_watch_id_key" ON "agent_triggers"("crm_watch_id");
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_crm_watch_id_fkey"
    FOREIGN KEY ("crm_watch_id") REFERENCES "comms_crm_record_watches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry forward current settings without replaying previously delivered changes.
INSERT INTO "agent_triggers" ("id", "agent_id", "type", "enabled", "status", "crm_watch_id", "updated_at")
SELECT gen_random_uuid(), watch."agent_id", 'event', watch."enabled",
    (CASE WHEN watch."enabled" THEN 'active' ELSE 'paused' END)::"AgentTriggerStatus",
    watch."id", CURRENT_TIMESTAMP
FROM "comms_crm_record_watches" AS watch
JOIN "agents" AS agent ON agent."id" = watch."agent_id" AND agent."organization_id" = watch."organization_id"
WHERE watch."target" = 'agent';
