-- A private mailbox starts with its owner's own Personal Assistant allowed
-- (docs/standards/connected-mailboxes.md). New connections get the grant when
-- they are made; this gives it once to the private mailboxes that already exist,
-- so a mailbox connected from Clients before this change is the same account its
-- owner's assistant works in.
--
-- The rows are the ordinary per-mailbox grants, issued by the owner, so the
-- owner can still revoke them. Only the organisation's system-managed
-- assistant that acts as the requesting person is eligible, exactly as
-- `mailboxPersonalAssistantWhere` selects it. Team mailboxes are untouched.
--
-- "Off" is the absence of a row, so a missing row alone cannot tell "never
-- chose" from "allowed it, then switched it off". The audit trail can: every
-- change wrote `mailbox.access.granted` or `mailbox.access.revoked` for that
-- mailbox and agent. A pair whose newest record is a switch-off stays off.
--
-- A row left by an earlier owner names the wrong issuer, which the runtime
-- rejects. It becomes the present owner's grant, as a transfer makes it now.

INSERT INTO "mailbox_connection_agent_access"
  ("id", "organization_id", "connection_id", "agent_id", "granted_by_user_id")
SELECT gen_random_uuid(), m."organization_id", m."id", a."id", m."owner_user_id"
FROM "mailbox_connections" m
JOIN "agents" a
  ON a."organization_id" = m."organization_id"
  AND a."agent_kind" = 'personal_assistant'
  AND a."system_managed" = true
  AND a."delegation_mode" = 'act_as_requesting_user'
  AND a."deleted_at" IS NULL
  AND (a."owner_user_id" IS NULL OR a."owner_user_id" = m."owner_user_id")
WHERE m."owner_user_id" IS NOT NULL
  AND m."team_id" IS NULL
  AND COALESCE((
    SELECT l."action" FROM "audit_logs" l
    WHERE l."organization_id" = m."organization_id"
      AND l."resource_type" = 'mailbox_connection'
      AND l."resource_id" = m."id"::text
      AND l."action" IN ('mailbox.access.granted', 'mailbox.access.revoked')
      AND l."outcome" = 'success'
      AND l."metadata" ->> 'agentId' = a."id"::text
    ORDER BY l."created_at" DESC
    LIMIT 1
  ), '') <> 'mailbox.access.revoked'
ON CONFLICT ("connection_id", "agent_id") DO UPDATE
  SET "granted_by_user_id" = EXCLUDED."granted_by_user_id"
  WHERE "mailbox_connection_agent_access"."granted_by_user_id" IS DISTINCT FROM EXCLUDED."granted_by_user_id";

-- Gmail: only a live connection that holds a mail permission is a mailbox.
INSERT INTO "gmail_mailbox_agent_access" ("connection_id", "agent_id", "owner_user_id")
SELECT c."id", a."id", c."owner_user_id"
FROM "comms_connections" c
JOIN "agents" a
  ON a."organization_id" = c."organization_id"
  AND a."agent_kind" = 'personal_assistant'
  AND a."system_managed" = true
  AND a."delegation_mode" = 'act_as_requesting_user'
  AND a."deleted_at" IS NULL
  AND (a."owner_user_id" IS NULL OR a."owner_user_id" = c."owner_user_id")
WHERE c."provider" = 'google'
  AND c."status" <> 'disconnected'
  AND c."transferred_at" IS NULL
  AND jsonb_typeof(c."granted_scopes") = 'array'
  AND c."granted_scopes" ?| ARRAY[
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/gmail.compose',
    'https://www.googleapis.com/auth/gmail.send',
    'https://www.googleapis.com/auth/gmail.modify'
  ]
  AND COALESCE((
    SELECT l."action" FROM "audit_logs" l
    WHERE l."organization_id" = c."organization_id"
      AND l."resource_type" = 'comms_connection'
      AND l."resource_id" = c."id"::text
      AND l."action" IN ('mailbox.access.granted', 'mailbox.access.revoked')
      AND l."outcome" = 'success'
      AND l."metadata" ->> 'agentId' = a."id"::text
    ORDER BY l."created_at" DESC
    LIMIT 1
  ), '') <> 'mailbox.access.revoked'
ON CONFLICT ("connection_id", "agent_id") DO UPDATE
  SET "owner_user_id" = EXCLUDED."owner_user_id"
  WHERE "gmail_mailbox_agent_access"."owner_user_id" IS DISTINCT FROM EXCLUDED."owner_user_id";
