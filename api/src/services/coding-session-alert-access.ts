import type { Prisma, PrismaClient } from '@prisma/client'
import { canReadExecutorHostSession } from '@nessie/executor-manage'
import { ExecutorSessionAlertMetadataSchema } from '@nessie/schemas'
import type { AlertReaderInput } from './alert-reader-authority.js'

/** Candidate rows carry no authority; admit their exact session before counting or projecting them. */
export const codingSessionAlertWhere = async (
  prisma: PrismaClient | Prisma.TransactionClient, input: AlertReaderInput,
): Promise<Prisma.UserAlertWhereInput> => {
  const candidates = await prisma.userAlert.findMany({ where: {
    organizationId: input.organizationId, userId: input.userId, kind: 'executor_session',
    metadata: { path: ['teamId'], equals: input.teamId },
  }, select: { id: true, executorId: true, executorSessionId: true, metadata: true } })
  const allowed: string[] = []
  for (const alert of candidates) {
    const metadata = ExecutorSessionAlertMetadataSchema.safeParse(alert.metadata)
    if (!metadata.success || metadata.data.teamId !== input.teamId
      || !alert.executorId || !alert.executorSessionId) continue
    if (await canReadExecutorHostSession(prisma, {
      organizationId: input.organizationId, userId: input.userId, teamId: input.teamId,
      executorId: alert.executorId, sessionId: alert.executorSessionId, actorContext: input.sourceActor,
    })) allowed.push(alert.id)
  }
  return { OR: [{ kind: { not: 'executor_session' } }, { id: { in: allowed } }] }
}
