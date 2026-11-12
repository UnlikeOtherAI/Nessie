import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference } from './captured-human-authority.js'

/** Stable original grant references only; request IDs do not create another grant. */
export const persistentCodingSource = (source: unknown) => {
  const parsed = AuthorizedActionContextSchema.safeParse(source)
  if (!parsed.success) return null
  const actor: AuthorizedActionContext = { ...parsed.data,
    actionContext: { ...parsed.data.actionContext, requestId: 'persistent-coding-session' } }
  const proofIds = [...new Set([actor.actionContext.uoaIdentity?.assuranceCredentialId,
    actor.actionContext.authorizerOrigin?.uoaIdentity?.assuranceCredentialId]
    .filter((id): id is string => Boolean(id)))].sort()
  if (!proofIds.length) return null
  const humanAuthority = captureHumanAuthorityReference(actor)
  const sourceDigest = createHash('sha256').update(JSON.stringify(humanAuthority)).digest('hex')
  return { humanAuthority, sourceDigest, proofIds }
}

/** Called only by the actual binder, after original custody and executor locks. No historical inference. */
export const capturePersistentCodingSource = async (
  tx: Prisma.TransactionClient, input: { executorId: string; ownerKey: string; actor: AuthorizedActionContext
    originalOwnerGeneration?: string | null },
): Promise<void> => {
  const source = persistentCodingSource(input.actor)
  if (!source) return
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(
    hashtextextended(${`coding-source:${input.executorId}:${input.ownerKey}`}, 0))`)
  await tx.executorCodingSessionSource.createMany({ data: [{ executorId: input.executorId,
    ownerKey: input.ownerKey, originalOwnerGeneration: input.originalOwnerGeneration ?? null, ...source }],
  skipDuplicates: true })
}
