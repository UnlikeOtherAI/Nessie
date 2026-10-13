import { Prisma, type PrismaClient } from '@prisma/client'
import { findRunExecuteJob, selectedTeamIdOf } from '@nessie/db'
import { RUN_CREDIT_BUDGET_PREPARE_TOPIC } from '@nessie/schemas'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { UoaBillingError } from './uoa-billing-client.js'
import { loadRunForActor } from './run-access.js'

type Subject = { organizationId: string; teamId: string }

type HeldRow = {
  enqueued_at: Date
  limit_credits: string | null
  preparation_status: string | null
  run_id: string
  thread_id: string | null
  thread_title: string | null
  channel_id: string | null
  channel_label: string | null
}

const selectedScope = (actor: AuthorizedActionContext, subject: Subject) => {
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId || actor.actionContext.uoaIdentity?.organizationId !== subject.organizationId
    || actor.actionContext.uoaIdentity?.teamId !== subject.teamId) {
    throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
      'The held run is outside the current billing team.', 403)
  }
  return { organizationId: actor.tenant.organizationId, teamId }
}

/** Customer-visible admission state is scoped by both local and UOA team IDs. */
export async function listHeldRunCreditBudgets(
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  subject: Subject,
  viewerSubject: string,
  canManageBilling: boolean,
) {
  const scope = selectedScope(actor, subject)
  const rows = await prisma.$queryRaw<HeldRow[]>(Prisma.sql`
    SELECT held.enqueued_at, held.payload #>> '{creditBudgetIntent,limitCredits}'
      AS limit_credits, prep.status AS preparation_status,
      origin.run_id::text AS run_id,
      thread.id::text AS thread_id, thread.title AS thread_title,
      channel.id::text AS channel_id, channel.label AS channel_label
    FROM queue_jobs AS held
    JOIN run_billing_origins AS origin
      -- A held job is live, and every live run job carries the typed link (D1).
      ON origin.run_id = held.run_id
    LEFT JOIN queue_jobs AS prep
      ON prep.idempotency_key = 'run-credit-budget:' || origin.run_id::text
    LEFT JOIN runs AS run ON run.id = origin.run_id
    LEFT JOIN threads AS thread ON thread.id = run.thread_id
    LEFT JOIN channels AS channel ON channel.id = thread.channel_id
      AND channel.team_id = origin.team_id AND channel.deleted_at IS NULL
    WHERE held.topic = 'run.execute' AND held.status = 'budget_held'
      AND origin.organization_id = ${scope.organizationId}::uuid
      AND origin.team_id = ${scope.teamId}::uuid
      AND origin.uoa_org_id = ${subject.organizationId}
      AND origin.uoa_team_id = ${subject.teamId}
      AND (${canManageBilling} OR origin.owner_subject = ${viewerSubject})
    ORDER BY held.enqueued_at DESC, origin.run_id DESC
    LIMIT 100
  `)
  const runs = []
  for (const row of rows) {
    // Billing managers may recover another person's run, but that does not
    // grant access to its private conversation title or navigation target.
    const readable = row.channel_id && row.thread_id
      ? await loadRunForActor(prisma, row.run_id, {
        organizationId: scope.organizationId, teamId: scope.teamId,
        userId: actor.actor.actorId,
      }) : null
    if (!readable || readable.channelId !== row.channel_id
      || readable.threadId !== row.thread_id) continue
    runs.push({
      run_id: row.run_id,
      conversation: { channel_id: row.channel_id!, thread_id: row.thread_id!,
        title: row.thread_title || row.channel_label || null },
      enqueued_at: row.enqueued_at.toISOString(),
      limit_credits: row.limit_credits,
      status: row.preparation_status === 'pending' || row.preparation_status === 'processing'
        ? 'preparing' as const : 'needs_reauthorization' as const,
    })
  }
  return { runs }
}

/** Replaces only the authorizer assertion; the cap, run and origin are immutable. */
export async function retryHeldRunCreditBudget(
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  subject: Subject,
  runId: string,
  viewerSubject: string,
  canManageBilling: boolean,
): Promise<{ status: 'preparing' | 'released' }> {
  const scope = selectedScope(actor, subject)
  return prisma.$transaction(async (tx) => {
    const origin = await tx.runBillingOrigin.findUnique({ where: { runId } })
    if (!origin || origin.organizationId !== scope.organizationId
      || origin.teamId !== scope.teamId || origin.uoaOrgId !== subject.organizationId
      || origin.uoaTeamId !== subject.teamId
      || (!canManageBilling && origin.ownerSubject !== viewerSubject)) {
      throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
        'This run is outside the current billing team.', 403)
    }
    const held = await findRunExecuteJob(runId, (where) =>
      tx.queueJob.findFirst({ where, select: { status: true } }))
    if (!held) {
      throw new UoaBillingError('UOA_BILLING_RUN_NOT_FOUND',
        'This run has no budget admission.', 404)
    }
    if (held.status !== 'budget_held') return { status: 'released' as const }
    const key = `run-credit-budget:${runId}`
    const existing = await tx.queueJob.findUnique({ where: { idempotencyKey: key },
      select: { id: true, status: true } })
    if (existing?.status === 'processing') return { status: 'preparing' as const }
    const payload = { runId, authorizerActorContext: actor }
    if (existing) {
      await tx.queueJob.updateMany({ where: {
        id: existing.id, status: { in: ['pending', 'dead', 'done'] },
      }, data: {
        payload, status: 'pending', attempt: 0, maxAttempts: 10,
        enqueuedAt: new Date(), lockedUntil: null, errorMessage: null,
        completedAt: null,
      } })
    } else {
      await tx.queueJob.create({ data: {
        topic: RUN_CREDIT_BUDGET_PREPARE_TOPIC, payload,
        idempotencyKey: key, maxAttempts: 10,
      } })
    }
    return { status: 'preparing' as const }
  })
}
