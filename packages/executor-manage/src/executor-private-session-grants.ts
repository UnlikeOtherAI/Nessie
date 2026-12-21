import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { executorPrivateSessionOwnerScope } from './executor-private-session-owner.js'

type Client = PrismaClient | Prisma.TransactionClient
const none: Prisma.ExecutorHostSessionWhereInput = { sessionId: { in: [] } }

/** Session identity comes from accepted owner-specific admission, never a daemon inventory. */
export const boundOwnerSessionGrant = async (db: Client, viewer: {
  userId: string; organizationId: string; teamId?: string | null
}, subject: string | null, actor?: AuthorizedActionContext): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  if (!subject || !viewer.teamId) return none
  const owners = await db.executorPrivateSessionOwner.findMany({ where: { ownerUserId: viewer.userId,
    ownerUoaSubject: subject, organizationId: viewer.organizationId, teamId: viewer.teamId, invalidatedAt: null },
  select: { executorId: true, generationId: true } })
  const admitted: Prisma.ExecutorHostSessionWhereInput[] = []
  for (const owner of owners) {
    const original = actor ? await executorPrivateSessionOwnerScope(db, actor, owner.executorId, 'read') : null
    if (actor && original?.generationId !== owner.generationId) continue
    const sessions = await db.executorPrivateSessionAdmission.findMany({ where: owner,
      select: { sessionId: true, ownerKey: true } })
    if (!sessions.length) continue
    admitted.push({ executorId: owner.executorId, OR: sessions.map(session => ({ ...session })),
      executor: { pairingOwnerUserId: viewer.userId, pairingOwner: { uoaSub: subject },
        ...(original ? { authorizationRevision: original.authorizationRevision,
          activeConnectionEpoch: BigInt(original.connectionEpoch) } : {}),
        privateSessionOwner: { is: { generationId: owner.generationId, invalidatedAt: null } } } })
  }
  return admitted.length ? { OR: admitted } : none
}

/** A read grant pins both humans and the already admitted session generation. */
export const boundSharedSessionGrant = async (db: Client, viewer: {
  userId: string; organizationId: string; teamId?: string | null
}, subject: string | null): Promise<Prisma.ExecutorHostSessionWhereInput> => {
  if (!subject || !viewer.teamId) return none
  const grants = await db.executorHostSessionShare.findMany({ where: {
    userId: viewer.userId, userUoaSubject: subject, user: { uoaSub: subject }, teamId: viewer.teamId,
    invalidatedAt: null, grantedByUserId: { not: null }, grantedByUoaSubject: { not: null },
    originalOwnerGeneration: { not: null }, session: { executor: { organizationId: viewer.organizationId } },
  }, select: { executorId: true, sessionId: true, grantedByUserId: true,
    grantedByUoaSubject: true, originalOwnerGeneration: true } })
  if (!grants.length) return none
  const admissions = await db.executorPrivateSessionAdmission.findMany({
    where: { OR: grants.map(grant => ({
      executorId: grant.executorId, sessionId: grant.sessionId, generationId: grant.originalOwnerGeneration!,
    })) },
    select: { executorId: true, sessionId: true, generationId: true, ownerKey: true },
  })
  const bySession = new Map(admissions.map(row => [row.executorId + '/' + row.sessionId, row]))
  const admitted: Prisma.ExecutorHostSessionWhereInput[] = []
  for (const grant of grants) {
    const session = bySession.get(grant.executorId + '/' + grant.sessionId)
    if (!session || session.generationId !== grant.originalOwnerGeneration) continue
    admitted.push({ executorId: grant.executorId, sessionId: grant.sessionId, ownerKey: session.ownerKey,
      executor: { pairingOwnerUserId: grant.grantedByUserId!, pairingOwner: { uoaSub: grant.grantedByUoaSubject! },
        privateSessionOwner: { is: { generationId: grant.originalOwnerGeneration!, invalidatedAt: null,
          ownerUserId: grant.grantedByUserId!, ownerUoaSubject: grant.grantedByUoaSubject!, teamId: viewer.teamId } } },
      shares: { some: { userId: viewer.userId, userUoaSubject: subject, user: { uoaSub: subject },
        teamId: viewer.teamId, grantedByUserId: grant.grantedByUserId, grantedByUoaSubject: grant.grantedByUoaSubject,
        originalOwnerGeneration: grant.originalOwnerGeneration, invalidatedAt: null } } })
  }
  return admitted.length ? { OR: admitted } : none
}
