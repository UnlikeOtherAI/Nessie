import { createHash } from 'node:crypto'
import type { Prisma, PrismaClient, KnowledgePageCreationReceipt } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import type {
  CreatePageInput, KnowledgePageRecord, MarkdownProjection, NativeKnowledgeProvider,
} from '@nessie/knowledge'

export const knowledgeCreationHashes = (body: Record<string, unknown>) => {
  const parsed = JSON.parse(JSON.stringify(body)) as Record<string, unknown>
  const content = { ...parsed }
  delete content.parentPageId
  delete content.position
  const hash = (value: unknown) => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')
  return { inputHash: hash(parsed), contentHash: hash(content) }
}

export const knowledgeCreationScope = (actor: AuthorizedActionContext, spaceId: string, key: string) => ({
  organizationId: actor.tenant.organizationId.toLowerCase(), teamId: selectedTeamIdOf(actor.tenant).toLowerCase(),
  actorType: actor.actor.actorType, actorId: actor.actor.actorId,
  spaceId: spaceId.toLowerCase(), key: key.toLowerCase(),
})

export const knowledgeCreationEnvelope = (receipt: KnowledgePageCreationReceipt) => ({
  key: receipt.key, contentHash: receipt.contentHash, parentPageId: receipt.parentPageId,
  createdRevision: receipt.createdRevision, createdVersionId: receipt.createdVersionId,
})

export const findKnowledgeCreationReceipt = (
  prisma: PrismaClient | Prisma.TransactionClient, actor: AuthorizedActionContext, spaceId: string, key: string,
) => prisma.knowledgePageCreationReceipt.findFirst({ where: knowledgeCreationScope(actor, spaceId, key) })

const lockCreationScope = async (
  tx: Prisma.TransactionClient, scope: ReturnType<typeof knowledgeCreationScope>,
): Promise<void> => {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${canonicalExecutorJson(scope)}, 0))`
}

/** An unknown outcome waits behind the original write before reporting absence. */
export const readKnowledgeCreationReceipt = (
  prisma: PrismaClient, actor: AuthorizedActionContext, spaceId: string, key: string,
) => prisma.$transaction(async (tx) => {
  const scope = knowledgeCreationScope(actor, spaceId, key)
  await lockCreationScope(tx, scope)
  return tx.knowledgePageCreationReceipt.findFirst({ where: scope })
})

export type KnowledgeCreationResult = {
  receipt: KnowledgePageCreationReceipt
  page: KnowledgePageRecord | null
  kind: 'created' | 'replayed' | 'conflict'
}

/** Also used when FileService owns the transaction that stores a file and its initial document version. */
export const createKnowledgePageWithReceiptInTransaction = async (
  tx: Prisma.TransactionClient,
  provider: NativeKnowledgeProvider,
  actor: AuthorizedActionContext,
  key: string,
  body: Record<string, unknown>,
  input: CreatePageInput,
  onCreated: (tx: Prisma.TransactionClient, page: KnowledgePageRecord) => Promise<void>,
  preparedMarkdown?: MarkdownProjection | null,
): Promise<KnowledgeCreationResult> => {
  const scope = knowledgeCreationScope(actor, input.spaceId, key)
  const hashes = knowledgeCreationHashes(body)
  await lockCreationScope(tx, scope)
  const existing = await tx.knowledgePageCreationReceipt.findFirst({ where: scope })
  if (existing) return { receipt: existing, page: null,
    kind: existing.inputHash === hashes.inputHash ? 'replayed' : 'conflict' }
  const page = await provider.createPageInTransaction(tx, input, preparedMarkdown)
  const receipt = await tx.knowledgePageCreationReceipt.create({ data: {
    ...scope, ...hashes, pageId: page.id, parentPageId: page.parentPageId,
    createdRevision: page.revision, createdVersionId: page.latestVersion?.id ?? null,
  } })
  await onCreated(tx, page)
  return { receipt, page, kind: 'created' }
}

/** Receipt, page, initial version and native hooks commit or roll back together. */
export const createKnowledgePageWithReceipt = async (
  prisma: PrismaClient,
  provider: NativeKnowledgeProvider,
  actor: AuthorizedActionContext,
  key: string,
  body: Record<string, unknown>,
  input: CreatePageInput,
  onCreated: (tx: Prisma.TransactionClient, page: KnowledgePageRecord) => Promise<void>,
): Promise<KnowledgeCreationResult> => {
  const committed = await prisma.$transaction((tx) => createKnowledgePageWithReceiptInTransaction(
    tx, provider, actor, key, body, input, onCreated,
  ))
  // Read current state after commit; original receipt fields never become fresh overwrite authority.
  const page = committed.receipt.pageId
    ? await provider.getPage(actor.tenant.organizationId, committed.receipt.pageId) : null
  return { ...committed, page }
}
