-- Old stable-key writers must be stopped before adoption (deploy drain manifest).
CREATE TABLE "public_object_publications" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "attachment_id" UUID,
  "logical_key" TEXT NOT NULL,
  "public_key" TEXT NOT NULL,
  "source_key" TEXT,
  "sha256" TEXT,
  "mime" TEXT,
  "size_bytes" BIGINT NOT NULL,
  "state" TEXT NOT NULL CHECK ("state" IN ('preparing', 'ready', 'active', 'retired')),
  "legacy" BOOLEAN NOT NULL DEFAULT false,
  "accounting_pending" BOOLEAN NOT NULL DEFAULT false,
  "actor_id" TEXT NOT NULL,
  "actor_type" "AuditActorType",
  "request_id" TEXT,
  "correlation_id" TEXT,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "public_object_publications_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "public_object_publications_public_key_key" ON "public_object_publications"("public_key");
CREATE INDEX "public_object_publications_next_attempt_at_id_idx" ON "public_object_publications"("next_attempt_at", "id");
CREATE INDEX "public_object_accounting_pending_idx" ON "public_object_publications"("accounting_pending", "organization_id");
CREATE INDEX "public_object_publications_organization_id_state_idx" ON "public_object_publications"("organization_id", "state");

-- Preserve saved legacy URLs. Runtime reconciles missing accounting under the
-- quota fence; no historical event is rewritten. Only signature-owned keys enter.
INSERT INTO "public_object_publications"
  ("organization_id", "attachment_id", "logical_key", "public_key", "source_key", "mime",
   "size_bytes", "state", "legacy", "accounting_pending", "actor_id", "expires_at")
SELECT i.organization_id, i.attachment_id, i.public_key, i.public_key, a.storage_key, a.mime,
  a.size_bytes, 'active', true, true, 'public-object-adoption', CURRENT_TIMESTAMP
FROM email_signature_images i JOIN attachments a ON a.id = i.attachment_id
WHERE i.public_key LIKE 'public/email-signature/' || i.organization_id::text || '/%'
ON CONFLICT ("public_key") DO NOTHING;

-- Accounted orphans are discoverable from the ledger, even if their net is zero.
-- Bytes with neither a reference nor an event require provider inventory.
INSERT INTO "public_object_publications"
  ("organization_id", "logical_key", "public_key", "size_bytes", "state", "legacy", "actor_id", "expires_at")
SELECT organization_id, metadata->>'publicKey', metadata->>'publicKey',
  GREATEST(SUM(delta_bytes), 0), 'retired', true, 'public-object-adoption', CURRENT_TIMESTAMP
FROM storage_usage_events
WHERE operation IN ('store.public', 'delete.public')
  AND metadata->>'publicKey' LIKE 'public/email-signature/' || organization_id::text || '/%'
GROUP BY organization_id, metadata->>'publicKey'
ON CONFLICT ("public_key") DO NOTHING;
