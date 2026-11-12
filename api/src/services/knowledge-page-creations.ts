import { Prisma, type PrismaClient, type KnowledgePageCreationReceipt } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { type AuthorizedActionContext } from '@nessie/schemas'
import { knowledgeCreationHashes, lockKnowledgeCreation as lockCreationScope } from '@nessie/knowledge'
export { knowledgeCreationHashes } from '@nessie/knowledge'
import type { CreatePageInput, KnowledgePageRecord, NativeKnowledgeProvider } from '@nessie/knowledge'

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

/** Versionless folders complete at revision zero; clearing staging is the durable completion marker. */
export const isKnowledgeCreationStaging = (
  receipt: Pick<KnowledgePageCreationReceipt, 'createdRevision' | 'stagedAttachments'>,
): boolean => receipt.createdRevision === 0 && receipt.stagedAttachments !== null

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
  const existing = await tx.knowledgePageCreationReceipt.findFirst({ where: scope })
  if (existing && (!isKnowledgeCreationStaging(existing) || existing.inputHash !== hashes.inputHash)) {
    return {
      receipt: existing, page: null, kind: existing.inputHash === hashes.inputHash ? 'replayed' : 'conflict',
    }
  }
  const page = await provider.createPageInTransaction(tx, input)
  const data = {
    ...scope, ...hashes, pageId: page.id, parentPageId: page.parentPageId,
    createdRevision: page.revision, createdVersionId: page.latestVersion?.id ?? null,
  }
  const receipt = existing
    ? await tx.knowledgePageCreationReceipt.update({ where: { id: existing.id },
        data: { ...data, stagedAttachments: Prisma.DbNull, stagedAt: null } })
    : await tx.knowledgePageCreationReceipt.create({ data })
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
