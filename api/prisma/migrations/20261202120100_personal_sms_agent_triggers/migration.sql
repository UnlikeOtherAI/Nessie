ALTER TABLE "agent_triggers" ADD COLUMN "personal_sms_access_id" UUID;
CREATE UNIQUE INDEX "agent_triggers_personal_sms_access_id_key" ON "agent_triggers"("personal_sms_access_id");
ALTER TABLE "agent_triggers" ADD CONSTRAINT "agent_triggers_personal_sms_access_id_fkey"
    FOREIGN KEY ("personal_sms_access_id") REFERENCES "comms_endpoint_agent_access"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "agent_triggers" ("id", "agent_id", "type", "enabled", "status", "personal_sms_access_id", "updated_at")
SELECT gen_random_uuid(), access."agent_id", 'event', access."mode" = 'auto',
    (CASE WHEN access."mode" = 'auto' THEN 'active' ELSE 'paused' END)::"AgentTriggerStatus",
    access."id", CURRENT_TIMESTAMP
FROM "comms_endpoint_agent_access" AS access
JOIN "sms_allocations" AS allocation ON allocation."endpoint_id" = access."endpoint_id"
WHERE allocation."ended_at" IS NULL
  AND allocation."messaging_shared_at" IS NULL
  AND allocation."personal_owner_sub" IS NOT NULL;
