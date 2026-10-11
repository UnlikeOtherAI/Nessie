import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { canUserReadRunDerivedRecord, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { KelpieError, kelpieRunBlockedSql, kelpieTerminal, kelpieToolPolicyAllows, resolveKelpieAccess,
  type KelpieJobRecord } from '@nessie/runtime/kelpie'
import { ResumeNotEntitled, ResumeRollback, resumeSuspendedRun } from './run-resume-core.js'

const ResumeState = z.object({ actorContext: AuthorizedActionContextSchema,
  interactive: z.literal(true), messageId: z.string().uuid() })

/** The terminal receipt and wake claim commit together; repeated receipts create no second run. */
export const resumeKelpieJobInTransaction = async (tx: Prisma.TransactionClient, jobId: string,
  authority: ResolveLiveEntitlementsDeps = {},
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${jobId}`}, 0))`)
  const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs WHERE id = ${jobId}::uuid`)
  const job = rows[0]
  if (!job || !kelpieTerminal(job.state) || !job.wait_run_id || job.resumed_run_id) return
  const saved = ResumeState.safeParse(job.resume_state)
  if (!saved.success) return
  const { actorContext, messageId } = saved.data
  const requester = actorContext.actor.actorType === 'user' ? actorContext.actor.actorId
    : actorContext.actionContext.effectiveUserId
  if (requester !== job.requester_user_id || actorContext.tenant.teamId !== job.team_id
    || actorContext.tenant.organizationId !== job.organization_id) return
  const run = await tx.run.findFirst({ where: { id: job.wait_run_id, threadId: job.thread_id,
    agentId: job.agent_id, status: 'waiting_input', cancelRequestedAt: null, pauseRequestedAt: null },
  select: { checkpoint: { select: { reason: true, consumedByRunId: true } },
    agent: { select: { toolPolicy: true } } } })
  if (!run || run.checkpoint?.reason !== 'kelpie_result' || run.checkpoint.consumedByRunId
    || !kelpieToolPolicyAllows(run.agent.toolPolicy, 'result')) return
  const permitted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT r.id FROM runs r
    WHERE r.id = ${job.wait_run_id}::uuid AND NOT ${kelpieRunBlockedSql()}`)
  if (!permitted.length) return
  let access
  try { access = await resolveKelpieAccess(tx, actorContext, authority) } catch (error) {
    if (error instanceof KelpieError) return
    throw error
  }
  const { owner, entitlements } = access
  if (owner.issuer !== job.owner_issuer || owner.subject !== job.owner_subject) return
  if (!await canUserReadRunDerivedRecord(tx, { organizationId: job.organization_id, runId: job.wait_run_id,
    userId: job.requester_user_id, uoaIdentity: actorContext.actionContext.uoaIdentity,
    liveEntitlements: entitlements })) return

  // A busy thread or changed checkpoint must not roll back the device's terminal receipt.
  // The housekeeping sweep retries this same atomic wake after a transient conflict.
  await tx.$executeRawUnsafe('SAVEPOINT kelpie_resume')
  try {
    const resumed = await resumeSuspendedRun(tx, {
      organizationId: job.organization_id, runId: job.wait_run_id, suspendedStatus: 'waiting_input',
      triggerMessageId: messageId, interactive: true, resumedByUserId: null,
      resumeActorContext: actorContext, queueKeyPrefix: 'run:kelpie', eventPayload: { kelpieJobId: job.id },
      preparedToolCalls: [{ toolCallId: `kelpie-result:${job.id}`, toolName: 'kelpie_job',
        arguments: { jobId: job.id, action: 'read' } }],
    })
    await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET resumed_run_id = ${resumed.runId}::uuid
      WHERE id = ${job.id}::uuid AND resumed_run_id IS NULL`)
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT kelpie_resume')
  } catch (error) {
    if (!(error instanceof ResumeRollback || error instanceof ResumeNotEntitled)) throw error
    await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT kelpie_resume')
    await tx.$executeRawUnsafe('RELEASE SAVEPOINT kelpie_resume')
  }
}
