import type { PrismaClient } from '@prisma/client'

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const readInt = (record: Record<string, unknown>, key: string): number => {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

/**
 * Resolve (mark kept or retire) an active/regressed project correction directly
 * from the Project Overview card, enforcing selected-team and project scope.
 */
export const resolveProjectCorrection = async (
  prisma: PrismaClient,
  input: {
    action: 'kept' | 'retire'
    actorUserId: string
    notes?: string
    organizationId: string
    projectId: string
    teamId: string
    thoughtId: string
  },
): Promise<boolean> => {
  return prisma.$transaction(async (tx) => {
    const row = await tx.thought.findFirst({
      where: {
        id: input.thoughtId,
        organizationId: input.organizationId,
        teamId: input.teamId,
        audienceType: 'project',
        audienceId: input.projectId,
        deletedAt: null,
        privateToAgentId: null,
        visibility: { not: 'private' },
        memoryType: 'procedural',
        memoryCategory: 'constraint',
        disclosureSources: { none: {} },
        metadata: { path: ['correction'], equals: true },
      },
      select: { id: true, metadata: true },
    })
    if (!row) return false

    const meta = asRecord(row.metadata)
    if (meta.status === 'retired') return false

    const nowIso = new Date().toISOString()
    const note = input.notes?.trim() || (
      input.action === 'retire'
        ? 'Retired from Project Overview.'
        : 'Marked kept from Project Overview.'
    )

    if (input.action === 'retire') {
      await tx.thought.update({
        where: { id: row.id },
        data: {
          metadata: { ...meta, correction: true, lastNotes: note, retiredAt: nowIso, status: 'retired' },
        },
      })
      await tx.thoughtReasoning.updateMany({
        where: { thoughtId: row.id, organizationId: input.organizationId, reasoningType: 'correction' },
        data: { outcome: 'superseded', outcomeNotes: note, outcomeAt: new Date() },
      })
      await tx.thoughtAuditLog.create({
        data: {
          thoughtId: row.id,
          action: 'correction_retired',
          actorType: 'user',
          actorId: input.actorUserId,
          diff: { reason: note, retiredAt: nowIso },
        },
      })
      return true
    }

    const checkedCount = readInt(meta, 'checkedCount') + 1
    const cleanStreak = readInt(meta, 'cleanStreak') + 1
    const nextStatus = cleanStreak >= 3 ? 'verified' : 'active'
    await tx.thought.update({
      where: { id: row.id },
      data: {
        metadata: {
          ...meta,
          checkedCount,
          cleanStreak,
          correction: true,
          lastCheckedAt: nowIso,
          lastNotes: note,
          status: nextStatus,
        },
      },
    })
    if (nextStatus === 'verified') {
      await tx.thoughtReasoning.updateMany({
        where: { thoughtId: row.id, organizationId: input.organizationId, reasoningType: 'correction' },
        data: { outcome: 'successful', outcomeNotes: note, outcomeAt: new Date() },
      })
    }
    await tx.thoughtAuditLog.create({
      data: {
        thoughtId: row.id,
        action: 'correction_verified',
        actorType: 'user',
        actorId: input.actorUserId,
        diff: { checkedCount, cleanStreak, notes: note, status: nextStatus, verdict: 'kept' },
      },
    })
    return true
  })
}
