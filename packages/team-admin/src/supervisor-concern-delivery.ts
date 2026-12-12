import type { PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  SUPERVISOR_CONCERN_PUSH_TOPIC,
  supervisorAlertKindsOf,
  supervisorConcernEventKey,
  type SupervisorConcernDeliverJobPayload,
  type SupervisorConcernPushJobPayload,
} from '@nessie/schemas'

import { buildSupervisedConversationThreadWhere } from './agent-record.js'
import { listLiveTeamAdministrators, type LiveTeamPerson } from './live-team-people.js'
import { readMemberSupervision } from './member-supervision.js'
import { appendSafeguardingCaseEvent } from './safeguarding-review.js'
import { conversationIsWithheld, lockSupervisedConversation } from './supervision-judgements.js'
import type { UoaRosterDeps } from './uoa-org-roster.js'

/*
 * Tell a supervisor (docs/standards/safeguarding-review.md → "Tell a
 * supervisor"). One concern becomes one bell row for each of the team's admins
 * who takes its kind — safety for every one of them — and a ring for each of
 * those rows. The admins are read live, then the rows are written under the
 * conversation's lock, and only while no safeguarding case withholds the
 * conversation and the supervisors may still read it. A muted admin still gets
 * the row: preferences and focus decide only the ring.
 */

export type SupervisorConcernDeliveryDeps = {
  rosterDeps?: UoaRosterDeps
  /** The team's admins now; replaced in tests. */
  listAdministrators?: typeof listLiveTeamAdministrators
  now?: () => Date
}

export type SupervisorConcernDelivery =
  | { outcome: 'delivered'; recipientUserIds: string[] }
  | { outcome: 'withheld' | 'unreadable' | 'already_delivered' | 'missing' }

export const deliverSupervisorConcern = async (
  prisma: PrismaClient,
  payload: SupervisorConcernDeliverJobPayload,
  deps: SupervisorConcernDeliveryDeps = {},
): Promise<SupervisorConcernDelivery> => {
  const concern = await prisma.supervisorConcern.findUnique({ where: { id: payload.concernId } })
  if (!concern) return { outcome: 'missing' }
  if (concern.deliveredAt) return { outcome: 'already_delivered' }
  const scope = { organizationId: concern.organizationId, teamId: concern.teamId }
  // Read before the lock: it may be a call to the sign-in provider, and a
  // failure here retries the job with nothing written.
  const administrators: LiveTeamPerson[] = await (deps.listAdministrators ?? listLiveTeamAdministrators)(
    prisma, { ...scope, ...(payload.uoaIdentity ? { uoaIdentity: payload.uoaIdentity } : {}) }, deps.rosterDeps ?? {})
  const candidates = [...new Set(administrators.map((person) => person.userId))]
    .filter((userId) => userId !== concern.memberUserId)
  const people = candidates.length > 0
    ? await prisma.user.findMany({ where: { id: { in: candidates } }, select: { id: true, preferences: true } })
    : []
  const takers = people.filter((person) => {
    const preferences = person.preferences && typeof person.preferences === 'object' && !Array.isArray(person.preferences)
      ? (person.preferences as Record<string, unknown>).supervisorAlertKinds : undefined
    return supervisorAlertKindsOf(preferences).has(concern.kind)
  }).map((person) => person.id)
  const now = deps.now?.() ?? new Date()
  return prisma.$transaction(async (tx) => {
    await lockSupervisedConversation(tx, concern.threadId)
    const current = await tx.supervisorConcern.findUnique({ where: { id: concern.id }, select: { deliveredAt: true } })
    if (!current) return { outcome: 'missing' as const }
    if (current.deliveredAt) return { outcome: 'already_delivered' as const }
    const settle = () => tx.supervisorConcern.update({ where: { id: concern.id }, data: { deliveredAt: now } })
    // The second outcome wins: a case opened since this concern was recorded
    // keeps it from everyone in the team, and the reviewer sees it on the case.
    if (await conversationIsWithheld(tx, concern.threadId)) {
      const withholding = await tx.safeguardingCase.findFirst({
        where: { threadId: concern.threadId, withheld: true }, orderBy: { openedAt: 'desc' }, select: { id: true },
      })
      if (withholding) {
        await appendSafeguardingCaseEvent(tx, {
          caseId: withholding.id, action: 'concern_withheld', note: concern.reason, runId: concern.runId,
        })
      }
      await settle()
      return { outcome: 'withheld' as const }
    }
    const member = { ...scope, memberUserId: concern.memberUserId }
    const stillSupervised = await readMemberSupervision(tx, { ...scope, userId: concern.memberUserId }) !== null
    const readable = stillSupervised && await tx.thread.count({
      where: { id: concern.threadId, ...buildSupervisedConversationThreadWhere(member) },
    }) > 0
    if (!readable) {
      await settle()
      return { outcome: 'unreadable' as const }
    }
    const eventKey = supervisorConcernEventKey(concern.id)
    if (takers.length > 0) {
      await tx.userAlert.createMany({
        data: takers.map((userId) => ({
          actorUserId: concern.memberUserId,
          eventKey,
          kind: 'supervisor_concern' as const,
          organizationId: concern.organizationId,
          supervisorConcernId: concern.id,
          userId,
        })),
        skipDuplicates: true,
      })
      for (const userId of takers) {
        const ring: SupervisorConcernPushJobPayload = {
          organizationId: concern.organizationId, userId, concernId: concern.id, eventKey,
        }
        await enqueueQueueJob(tx, {
          idempotencyKey: `push:${eventKey}:${userId}`,
          maxAttempts: 5,
          payload: ring,
          topic: SUPERVISOR_CONCERN_PUSH_TOPIC,
        })
      }
    }
    await settle()
    return { outcome: 'delivered' as const, recipientUserIds: takers }
  })
}
