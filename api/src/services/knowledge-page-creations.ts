import { createHash, randomUUID } from 'node:crypto'
import type { OperationReceipt, Prisma, PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, selectedTeamIdOf } from '@nessie/db'
import { canonicalExecutorJson, type AuthorizedActionContext } from '@nessie/schemas'
import type { CreatePageInput, KnowledgePageRecord, NativeKnowledgeProvider } from '@nessie/knowledge'

export type KnowledgePageCreationReceiptRecord = {
  id: string
  organizationId: string
  teamId: string
  actorType: string
  actorId: string
  spaceId: string
  key: string
  inputHash: string
  contentHash: string
  pageId: string | null
  parentPageId: string | null
  createdRevision: number
  createdVersionId: string | null
  createdAt: Date
}

export const knowledgeCreationReceiptScopeId = (scope: {
  organizationId: string
  teamId: string
  actorType: string
  actorId: string
  spaceId: string
}): string =>
  `${scope.organizationId}:${scope.teamId}:${scope.actorType}:${scope.actorId}:${scope.spaceId}`

const toKnowledgeCreationReceipt = (row: OperationReceipt): KnowledgePageCreationReceiptRecord => {
  const payload = (row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload))
    ? row.payload as Record<string, unknown>
    : {}
  return {
    id: row.id ?? '',
    organizationId: row.organizationId ?? '',
    teamId: typeof payload.teamId === 'string' ? payload.teamId : '',
    actorType: typeof payload.actorType === 'string' ? payload.actorType : '',
    actorId: typeof payload.actorId === 'string' ? payload.actorId : '',
    spaceId: typeof payload.spaceId === 'string' ? payload.spaceId : '',
    key: row.operationKey,
    inputHash: row.inputHash ?? '',
    contentHash: typeof payload.contentHash === 'string' ? payload.contentHash : '',
    pageId: typeof payload.pageId === 'string' ? payload.pageId : null,
    parentPageId: typeof payload.parentPageId === 'string' ? payload.parentPageId : null,
    createdRevision: typeof payload.createdRevision === 'number' ? payload.createdRevision : 0,
    createdVersionId: typeof payload.createdVersionId === 'string' ? payload.createdVersionId : (row.status ?? null),
    createdAt: row.createdAt,
  }
}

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

export const knowledgeCreationEnvelope = (receipt: KnowledgePageCreationReceiptRecord) => ({
  key: receipt.key, contentHash: receipt.contentHash, parentPageId: receipt.parentPageId,
  createdRevision: receipt.createdRevision, createdVersionId: receipt.createdVersionId,
})

const findByScope = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  scope: ReturnType<typeof knowledgeCreationScope>,
): Promise<KnowledgePageCreationReceiptRecord | null> => {
  const row = await prisma.operationReceipt.findUnique({
    where: {
      scopeKind_scopeId_operationKey: {
        scopeKind: OPERATION_RECEIPT_SCOPE.KNOWLEDGE_PAGE_CREATION,
        scopeId: knowledgeCreationReceiptScopeId(scope),
        operationKey: scope.key,
      },
    },
  })
  return row ? toKnowledgeCreationReceipt(row) : null
}

export const findKnowledgeCreationReceipt = (
  prisma: PrismaClient | Prisma.TransactionClient, actor: AuthorizedActionContext, spaceId: string, key: string,
) => findByScope(prisma, knowledgeCreationScope(actor, spaceId, key))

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
  return findByScope(tx, scope)
})

export type KnowledgeCreationResult = {
  receipt: KnowledgePageCreationReceiptRecord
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
): Promise<KnowledgeCreationResult> => {
  const scope = knowledgeCreationScope(actor, input.spaceId, key)
  const hashes = knowledgeCreationHashes(body)
  await lockCreationScope(tx, scope)
  const existing = await findByScope(tx, scope)
  if (existing) return { receipt: existing, page: null,
    kind: existing.inputHash === hashes.inputHash ? 'replayed' : 'conflict' }
  const page = await provider.createPageInTransaction(tx, input)
  const createdVersionId = page.latestVersion?.id ?? null
  const created = await tx.operationReceipt.create({
    data: {
      scopeKind: OPERATION_RECEIPT_SCOPE.KNOWLEDGE_PAGE_CREATION,
      scopeId: knowledgeCreationReceiptScopeId(scope),
      operationKey: scope.key,
      id: randomUUID(),
      organizationId: scope.organizationId,
      inputHash: hashes.inputHash,
      status: createdVersionId,
      payload: {
        teamId: scope.teamId,
        actorType: scope.actorType,
        actorId: scope.actorId,
        spaceId: scope.spaceId,
        contentHash: hashes.contentHash,
        pageId: page.id,
        parentPageId: page.parentPageId,
        createdRevision: page.revision,
        createdVersionId,
      },
    },
  })
  const receipt = toKnowledgeCreationReceipt(created)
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
