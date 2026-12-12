import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { canUserReadRunDerivedRecord, consumeActorHumanAuthority, prepareActorHumanAuthority,
  matchesCapturedHumanAuthority, loadUoaDelegatedIdentitySettings,
  type HumanAuthorityAdmission, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { kelpieRunBlockedSql, kelpieTerminal, kelpieToolPolicyAllows,
  type KelpieJobRecord, type KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { ResumeNotEntitled, ResumeRollback, resumeSuspendedRun, type VerifyCheckpointEvidence } from './run-resume-core.js'

type KelpieResumeDeps = ResolveLiveEntitlementsDeps & { humanAuthority?: HumanAuthorityAdmission;
  checkpointEvidenceFor?: (reader: AuthorizedActionContext) => VerifyCheckpointEvidence }

const ResumeState = z.object({ actorContext: AuthorizedActionContextSchema,
  interactive: z.literal(true), messageId: z.string().uuid() })

/** The terminal receipt and wake claim commit together; repeated receipts create no second run. */
export const resumeKelpieJobInTransaction = async (tx: Prisma.TransactionClient, jobId: string,
  authority: KelpieResumeDeps & { preparedActor?: AuthorizedActionContext } = {},
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${jobId}`}, 0))`)
  const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs WHERE id = ${jobId}::uuid`)
  const job = rows[0]
  if (!job || !kelpieTerminal(job.state) || !job.wait_run_id || job.resumed_run_id) return
  const saved = ResumeState.safeParse(job.resume_state)
  if (!saved.success) return
  const { messageId } = saved.data
  const actorContext = authority.preparedActor
  if (!actorContext || actorContext.actionContext.agentCredentialId
    || !matchesCapturedHumanAuthority(saved.data.actorContext, actorContext)) return
  const requester = actorContext.actor.actorType === 'user' ? actorContext.actor.actorId
    : actorContext.actionContext.effectiveUserId
  if (requester !== job.requester_user_id || actorContext.tenant.teamId !== job.team_id
    || actorContext.tenant.organizationId !== job.organization_id) return
  const run = await tx.run.findFirst({ where: { id: job.wait_run_id, threadId: job.thread_id,
    agentId: job.agent_id, status: 'waiting_input', cancelRequestedAt: null, pauseRequestedAt: null },
  select: { authorizationOrigin: true, authorityCapturePending: true,
    checkpoint: { select: { reason: true, consumedByRunId: true } },
    agent: { select: { toolPolicy: true } } } })
  if (!run || run.checkpoint?.reason !== 'kelpie_result' || run.checkpoint.consumedByRunId
    || !kelpieToolPolicyAllows(run.agent.toolPolicy, 'result')) return
  const permitted = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT r.id FROM runs r
    WHERE r.id = ${job.wait_run_id}::uuid AND NOT ${kelpieRunBlockedSql()}`)
  if (!permitted.length) return
  if (run.authorityCapturePending || !matchesCapturedHumanAuthority(run.authorizationOrigin, actorContext)) return
  const source = await tx.run.findUnique({ where: { id: job.run_id },
    select: { authorizationOrigin: true, authorityCapturePending: true } })
  if (!source || source.authorityCapturePending
    || !matchesCapturedHumanAuthority(source.authorizationOrigin, actorContext)) return
  const admitted = await consumeActorHumanAuthority(tx, actorContext)
  const settings = authority.settings === undefined ? loadUoaDelegatedIdentitySettings() : authority.settings
  if (admitted.status !== 'allowed' || admitted.entitlements.kind !== 'uoa'
    || !settings || settings.authBaseUrl !== job.owner_issuer
    || actorContext.actionContext.uoaIdentity?.subject !== job.owner_subject) return
  const entitlements = admitted.entitlements
  if (!await canUserReadRunDerivedRecord(tx, { organizationId: job.organization_id, runId: job.wait_run_id,
    userId: job.requester_user_id, uoaIdentity: actorContext.actionContext.uoaIdentity,
    liveEntitlements: entitlements })) return

  // A busy thread or changed checkpoint must not roll back the device's terminal receipt.
  // The housekeeping sweep retries this same atomic wake after a transient conflict.
  await tx.$executeRawUnsafe('SAVEPOINT kelpie_resume')
  try {
    const resumed = await resumeSuspendedRun(tx, {
      admitNarrative: authority.checkpointEvidenceFor?.(actorContext),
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

/** Each terminal write keeps its receipt even when this independently prepared wake is denied. */
export const createKelpieResumeHook = (prisma: import('@prisma/client').PrismaClient,
  deps: KelpieResumeDeps = {},
): KelpieTerminalHook => {
  const noop: KelpieTerminalHook = async () => undefined
  return Object.assign(noop, { prepare: async (jobId: string): Promise<KelpieTerminalHook> => {
    if (!deps.humanAuthority) return async () => undefined
    const rows = await prisma.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs WHERE id = ${jobId}::uuid`)
    const job = rows[0]
    const saved = ResumeState.safeParse(job?.resume_state)
    if (!job?.wait_run_id || !saved.success
      || saved.data.actorContext.actionContext.agentCredentialId) return async () => undefined
    const run = await prisma.run.findUnique({ where: { id: job.wait_run_id },
      select: { authorizationOrigin: true, authorityCapturePending: true } })
    if (!run || run.authorityCapturePending
      || !matchesCapturedHumanAuthority(run.authorizationOrigin, saved.data.actorContext)) return async () => undefined
    const source = await prisma.run.findUnique({ where: { id: job.run_id },
      select: { authorizationOrigin: true, authorityCapturePending: true } })
    if (!source || source.authorityCapturePending
      || !matchesCapturedHumanAuthority(source.authorizationOrigin, saved.data.actorContext)) {
      return async () => undefined
    }
    const prepared = await prepareActorHumanAuthority(deps.humanAuthority, saved.data.actorContext)
    if (!prepared.actorContext) return async () => undefined
    const actor = prepared.actorContext
    const binding = JSON.stringify(job.resume_state)
    return async (tx, current) => {
      if (current.id !== job.id || current.wait_run_id !== job.wait_run_id
        || JSON.stringify(current.resume_state) !== binding) return
      await resumeKelpieJobInTransaction(tx, current.id, { ...deps, preparedActor: actor })
    }
  } })
}
