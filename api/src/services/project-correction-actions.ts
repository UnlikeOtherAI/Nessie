import type { PrismaClient } from '@prisma/client'

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const readInt = (record: Record<string, unknown>, key: string): number => {
  const value = record[key]
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

export type ResolveProjectCorrectionOutcome = 'updated' | 'stale' | 'not_found'

type LockedCorrectionRow = {
  id: string
  metadata: unknown
}

/**
 * Atomically resolve (mark kept or retire) a regressed project correction from
 * the Project Overview card. Locks the thought row with `FOR UPDATE`, enforces
 * the canonical selected-team/project/suppression/disclosure eligibility
 * predicate, requires the rule to still be `regressed` (preventing concurrent
 * Keep/Retire resurrection or repeated-click streak inflation), and soft-deletes
 * retired rows (`deleted_at = now()`) so ordinary lexical recall excludes them.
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
): Promise<ResolveProjectCorrectionOutcome> => {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<LockedCorrectionRow[]>`
      SELECT th.id, th.metadata
      FROM thoughts th
      WHERE th.id = ${input.thoughtId}::uuid
        AND th.organization_id = ${input.organizationId}::uuid
        AND th.team_id = ${input.teamId}::uuid
        AND th.audience_type = 'project'::"ThoughtAudienceType"
        AND th.audience_id = ${input.projectId}::uuid
        AND th.private_to_agent_id IS NULL
        AND th.visibility <> 'private'::"ThoughtVisibility"
        AND th.memory_type = 'procedural'::"ThoughtMemoryType"
        AND th.memory_category = 'constraint'::"ThoughtMemoryCategory"
        AND COALESCE(th.metadata->>'correction', 'false') = 'true'
        AND COALESCE(th.metadata->>'suppressed', 'false') <> 'true'
        AND NOT EXISTS (
          SELECT 1 FROM thought_disclosure_sources tds WHERE tds.thought_id = th.id
        )
      FOR UPDATE OF th
    `
    const row = locked[0]
    if (!row) return 'not_found'

    // Re-check live state inside the lock: retired/soft-deleted or already-resolved
    // rules reject stale concurrent requests cleanly with 409 Conflict.
    const liveRow = await tx.thought.findUnique({
      where: { id: row.id },
      select: { deletedAt: true, metadata: true },
    })
    if (!liveRow) return 'not_found'
    const meta = asRecord(liveRow.metadata)
    if (liveRow.deletedAt !== null || meta.status !== 'regressed') {
      return 'stale'
    }

    const now = new Date()
    const nowIso = now.toISOString()
    const note = input.notes?.trim() || (
      input.action === 'retire'
        ? 'Retired from Project Overview.'
        : 'Marked kept from Project Overview.'
    )

    if (input.action === 'retire') {
      await tx.thought.update({
        where: { id: row.id },
        data: {
          deletedAt: now,
          metadata: { ...meta, correction: true, lastNotes: note, retiredAt: nowIso, status: 'retired' },
        },
      })
      await tx.thoughtReasoning.updateMany({
        where: { thoughtId: row.id, organizationId: input.organizationId, reasoningType: 'correction' },
        data: { outcome: 'superseded', outcomeNotes: note, outcomeAt: now },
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
      return 'updated'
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
        data: { outcome: 'successful', outcomeNotes: note, outcomeAt: now },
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
    return 'updated'
  })
}
