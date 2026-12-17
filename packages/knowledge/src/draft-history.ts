import { Prisma } from '@prisma/client'

type Tx = Prisma.TransactionClient

/** Serialize the trigger's creation timestamp with edits of drafts it could watch. */
export const lockDocumentTriggerBaseline = async (tx: Tx, projectId: string, mode: 'saving' | 'creating') => {
  const lock = mode === 'saving' ? Prisma.sql`pg_advisory_xact_lock_shared` : Prisma.sql`pg_advisory_xact_lock`
  await tx.$executeRaw(Prisma.sql`SELECT ${lock}(hashtextextended(${`document-trigger-baseline:${projectId}`}, 0))`)
}

export const crossesDocumentTriggerBaseline = async (
  tx: Tx, page: { id: string; projectId: string; spaceId: string; kind: string }, versionId: string,
): Promise<boolean> => {
  await lockDocumentTriggerBaseline(tx, page.projectId, 'saving')
  const [row] = await tx.$queryRaw<{ needed: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM agent_triggers t
      JOIN knowledge_page_versions v ON v.id = ${versionId}::uuid
      WHERE t.type = 'document_changed' AND t.scope_project_id = ${page.projectId}::uuid
        AND t.retired_at IS NULL AND t.created_at > v.created_at
        AND t.config->>'spaceId' = ${page.spaceId}
        AND COALESCE(t.config->>'fireOn', 'save') = 'save'
        AND (t.config->>'kinds' IS NULL OR t.config->'kinds' ? ${page.kind})
        AND (t.config->>'pageIds' IS NULL OR t.config->'pageIds' ? ${page.id})
    ) AS needed`
  return row?.needed === true
}

/** A folder mirror may have computed the digest after this revision's journal row was written. */
export const rememberRetiredFileDigest = async (tx: Tx, pageId: string, versionId: string): Promise<void> => {
  await tx.$executeRaw`
    UPDATE knowledge_change_journal j SET file_content_hash = COALESCE(v.source_content_hash, a.stored_sha256)
    FROM knowledge_page_versions v JOIN attachments a ON a.id = v.attachment_id
    WHERE v.id = ${versionId}::uuid AND v.page_id = ${pageId}::uuid
      AND j.page_id = v.page_id AND j.organization_id = a.organization_id AND j.version_id = v.id
      AND j.kind IN ('page_created', 'version_created') AND COALESCE(j.draft_revision, 0) = v.draft_revision
      AND j.file_content_hash IS NULL AND COALESCE(v.source_content_hash, a.stored_sha256) IS NOT NULL`
}

/** Legacy copy attached its initial version source to the drawer in the same copy request. */
export const detachLegacyCopySource = async (
  tx: Tx, page: { id: string; organizationId: string }, attachmentId: string,
): Promise<void> => {
  await tx.$executeRaw`
    UPDATE attachments a SET knowledge_page_id = NULL
    WHERE a.id = ${attachmentId}::uuid AND a.organization_id = ${page.organizationId}::uuid
      AND a.knowledge_page_id = ${page.id}::uuid
      AND EXISTS (
        SELECT 1 FROM audit_logs l JOIN storage_usage_events e
          ON e.organization_id = l.organization_id AND e.request_id = l.request_id AND e.actor_id = l.actor_id
        WHERE l.organization_id = a.organization_id AND l.resource_type = 'knowledge_page'
          AND l.resource_id = ${page.id} AND l.action = 'kb.page.created' AND l.outcome = 'success'
          AND l.metadata->>'copiedFromPageId' IS NOT NULL AND e.operation = 'store'
          AND e.attachment_id = a.id
      )`
}
