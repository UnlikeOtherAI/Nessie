import { Prisma, type PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority, type EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext, DevPauseBody } from '@nessie/schemas'
import { queueDevPauseInterrupts } from './dev-pause-interrupts.js'
import { cancelT3OrganizeTurns, clearT3Organize } from './t3-organize-queue.js'
import { lockExecutorConnection } from './executor-daemon-proof.js'
import { devAgentMayManage, devManagedMachine } from './dev-machines.js'

/** Store the admission fence and the managed-turn interrupts together, under the start reservation lock. */
export const changeDevPause = async (prisma: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, executorId: string, body: DevPauseBody | null, agentId?: string) =>
  prisma.$transaction(async tx => {
    await lockExecutorConnection(tx, executorId)
    await tx.$queryRaw`SELECT id FROM executors WHERE id = ${executorId}::uuid FOR NO KEY UPDATE`
    const machine = await devManagedMachine(tx, actor, executorId)
    const teamId = actor.tenant.teamId
    if (!machine || !teamId) return null
    if (agentId && !await devAgentMayManage(tx, machine, agentId, teamId)) return null
    const now = new Date()
    const until = body?.until ? new Date(body.until) : null
    if (until && until <= now) return { error: 'PAUSE_DEADLINE_PASSED' } as const
    const userId = actor.actor.actorId
    const scope = { organizationId: machine.organizationId, teamId, userId }
    const authority = await captureSavedActorAuthority(tx, scope, actor)
    if (authority.decision.status !== 'allowed' || !authority.origin) return null
    await tx.executor.update({ where: { id: executorId }, data: {
      devPausedAt: body ? now : null, devPausedUntil: until,
      devPausedBy: body ? { kind: agentId ? 'agent' : 'person', id: agentId ?? userId, origin: authority.origin } : Prisma.DbNull,
    } })
    if (!body) return { resumed: true } as const
    await cancelT3OrganizeTurns(tx, executorId)
    await tx.executorT3SessionFeed.updateMany({ where: { executorId },
      data: { ...clearT3Organize, digest: null, ciphertext: null } })
    await queueDevPauseInterrupts(tx, encryption, executorId, now)
    return { pause: { pausedAt: now.toISOString(), until: until?.toISOString() ?? null, by: null } } as const
  })
