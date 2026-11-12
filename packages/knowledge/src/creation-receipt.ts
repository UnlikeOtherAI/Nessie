import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { canonicalExecutorJson } from '@nessie/schemas'

/** Structural receipt scope, never a substitute for the caller's live admission. */
export type KnowledgeCreationScope = {
  organizationId: string; teamId: string; actorType: string; actorId: string; spaceId: string; key: string
}

export const knowledgeCreationHashes = (body: Record<string, unknown>) => {
  const parsed = JSON.parse(JSON.stringify(body)) as Record<string, unknown>
  const content = { ...parsed }
  delete content.parentPageId
  delete content.position
  const hash = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
  return { inputHash: hash(parsed), contentHash: hash(content) }
}

/** A stable default for old clients; callers may supply their own operation UUID. */
export const knowledgeTransformationKey = (body: Record<string, unknown>): string => {
  const hash = knowledgeCreationHashes(body).inputHash
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export const lockKnowledgeCreation = async (
  tx: Prisma.TransactionClient, scope: KnowledgeCreationScope,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${canonicalExecutorJson(scope)}, 0))`
}
