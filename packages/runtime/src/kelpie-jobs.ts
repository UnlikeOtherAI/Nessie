import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KelpieCommandSchema, KelpieOwnerSchema, KELPIE_LIVENESS_MS,
  type KelpieCommand, type KelpieJob, type KelpieOwner, type AuthorizedActionContext,
  AuthorizedActionContextSchema } from '@nessie/schemas'
import { kelpieJobView, kelpieNotFound, kelpieOwnerMatches, kelpieTerminal, kelpieUnavailable,
  sealKelpie, openKelpie, type KelpieJobRecord, type KelpieStore, type KelpieTerminalHook } from './kelpie-records.js'
import type { EncryptionKeyRingInput } from './secret-crypto.js'

export type CreateKelpieJobInput = {
  owner: KelpieOwner; requesterUserId: string; deviceId: string; organizationId: string; teamId: string;
  agentId: string; threadId: string; runId: string; toolCallId: string; operation: KelpieCommand['operation'];
  tabId: string | null; tabVersion: string | null; input: Record<string, unknown>; deadline: Date;
  resumeState: KelpieResumeState; waitForResult: boolean;
}
export type KelpieResumeState = { actorContext: AuthorizedActionContext; interactive: boolean; messageId: string }
export type KelpieJobScope = { owner: KelpieOwner; teamId: string; jobId: string }
/** Caller must first authorize personal access through the ordinary tool policy and live team entitlement. */
export const createKelpieJob = async (
  prisma: PrismaClient, ring: EncryptionKeyRingInput, input: CreateKelpieJobInput,
): Promise<KelpieJob> => {
  KelpieOwnerSchema.parse(input.owner)
  AuthorizedActionContextSchema.parse(input.resumeState.actorContext)
  const id = randomUUID()
  const attemptId = randomUUID()
  KelpieCommandSchema.parse({ type: 'command', generation: randomUUID(), jobId: id, attemptId,
    seq: 1, deadline: input.deadline.toISOString(), operation: input.operation, tabId: input.tabId,
    tabVersion: input.tabVersion, input: input.input })
  if (!input.toolCallId || input.toolCallId.length > 200
    || input.deadline.getTime() <= Date.now() || input.deadline.getTime() > Date.now() + 15 * 60_000) {
    throw new Error('Invalid Kelpie job deadline or tool call.')
  }
  return prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-run:${input.runId}`}, 0))`)
    const existing = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs
      WHERE run_id = ${input.runId}::uuid AND tool_call_id = ${input.toolCallId}`)
    if (existing[0]) {
      if (!kelpieOwnerMatches(existing[0], input.owner) || existing[0].team_id !== input.teamId
        || existing[0].agent_id !== input.agentId || existing[0].thread_id !== input.threadId
        || existing[0].device_id !== input.deviceId || existing[0].operation !== input.operation
        || existing[0].tab_id !== input.tabId || existing[0].tab_version !== input.tabVersion
        || JSON.stringify(openKelpie(ring, existing[0].input_ciphertext)) !== JSON.stringify(input.input)) {
        kelpieNotFound()
      }
      return kelpieJobView(ring, existing[0])
    }
    const binding = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT r.id FROM runs r
      JOIN threads t ON t.id = r.thread_id JOIN channels c ON c.id = t.channel_id
      JOIN agents a ON a.id = r.agent_id JOIN users u ON u.id = ${input.requesterUserId}::uuid
      WHERE r.id = ${input.runId}::uuid AND r.agent_id = ${input.agentId}::uuid
        AND r.thread_id = ${input.threadId}::uuid AND c.organization_id = ${input.organizationId}::uuid
        AND c.team_id = ${input.teamId}::uuid AND a.organization_id = c.organization_id
        AND u.uoa_sub = ${input.owner.subject}
        AND (r.principal_user_id IS NULL OR r.principal_user_id = u.id)
        AND r.status IN ('running', 'pending') AND r.cancel_requested_at IS NULL`)
    if (binding.length !== 1) kelpieNotFound()
    const device = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM kelpie_devices
      WHERE id = ${input.deviceId}::uuid AND owner_issuer = ${input.owner.issuer}
        AND owner_subject = ${input.owner.subject} AND revoked_at IS NULL AND lifecycle = 'ready'
        AND last_seen_at > now() - (${KELPIE_LIVENESS_MS} * interval '1 millisecond')
        AND ${input.operation === 'extract' ? 'page.extract' : 'browser.control'} = ANY(capabilities)
        AND (${input.operation !== 'extract'} OR model_ready = true) FOR UPDATE`)
    if (!device.length) kelpieUnavailable()
    const active = await tx.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`SELECT count(*) FROM kelpie_jobs
      WHERE device_id = ${input.deviceId}::uuid AND state IN ('queued', 'accepted', 'progress')`)
    if (Number(active[0]?.count) >= 32) kelpieUnavailable()
    const rows = await tx.$queryRaw<KelpieJobRecord[]>(Prisma.sql`INSERT INTO kelpie_jobs
      (id, device_id, owner_issuer, owner_subject, organization_id, team_id, agent_id, thread_id, run_id,
        tool_call_id, operation, tab_id, tab_version, attempt_id, input_ciphertext, deadline,
        requester_user_id, resume_state, wait_run_id, waiter_registered_at)
      VALUES (${id}::uuid, ${input.deviceId}::uuid, ${input.owner.issuer}, ${input.owner.subject},
        ${input.organizationId}::uuid, ${input.teamId}::uuid, ${input.agentId}::uuid, ${input.threadId}::uuid,
        ${input.runId}::uuid, ${input.toolCallId}, ${input.operation}, ${input.tabId}, ${input.tabVersion},
        ${attemptId}::uuid, ${sealKelpie(ring, input.input)}, ${input.deadline}, ${input.requesterUserId}::uuid,
        ${JSON.stringify(input.resumeState)}::jsonb,
        ${input.waitForResult ? input.runId : null}::uuid,
        CASE WHEN ${input.waitForResult} THEN now() ELSE NULL END) RETURNING *`)
    return kelpieJobView(ring, rows[0]!)
  })
}
export const readKelpieJobRecord = async (db: KelpieStore, scope: KelpieJobScope): Promise<KelpieJobRecord> => {
  const rows = await db.$queryRaw<KelpieJobRecord[]>(Prisma.sql`SELECT * FROM kelpie_jobs
    WHERE id = ${scope.jobId}::uuid AND team_id = ${scope.teamId}::uuid
      AND owner_issuer = ${scope.owner.issuer} AND owner_subject = ${scope.owner.subject}`)
  return rows[0] ?? kelpieNotFound()
}
export const readKelpieJob = async (db: KelpieStore, ring: EncryptionKeyRingInput,
  scope: KelpieJobScope): Promise<KelpieJob> => kelpieJobView(ring, await readKelpieJobRecord(db, scope))
export const cancelKelpieJob = async (db: KelpieStore, scope: KelpieJobScope): Promise<void> => {
  const row = await readKelpieJobRecord(db, scope)
  if (kelpieTerminal(row.state)) return
  await db.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET cancel_requested_at = COALESCE(cancel_requested_at, now())
    WHERE id = ${row.id}::uuid AND state IN ('queued', 'accepted', 'progress')`)
}
/** Shares the same job lock as terminal receipt: fast completion cannot lose a waiter. */
export const registerKelpieWaiter = async (tx: Prisma.TransactionClient, scope: KelpieJobScope,
  onTerminal: KelpieTerminalHook, waiter?: { runId: string; resumeState: KelpieResumeState },
): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${scope.jobId}`}, 0))`)
  const row = await readKelpieJobRecord(tx, scope)
  if (waiter) {
    const current = await tx.run.findFirst({ where: { id: waiter.runId, agentId: row.agent_id,
      threadId: row.thread_id, cancelRequestedAt: null,
      thread: { channel: { organizationId: row.organization_id, teamId: row.team_id } } }, select: { id: true } })
    const actor = AuthorizedActionContextSchema.parse(waiter.resumeState.actorContext)
    const requester = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
    if (!current || row.requester_user_id !== requester || actor.tenant.teamId !== row.team_id
      || actor.tenant.organizationId !== row.organization_id || actor.actionContext.threadId !== row.thread_id
      || actor.actionContext.agentId !== row.agent_id) kelpieNotFound()
  }
  await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET waiter_registered_at = COALESCE(waiter_registered_at, now()),
    wait_run_id = ${waiter?.runId ?? row.run_id}::uuid,
    resume_state = ${JSON.stringify(waiter?.resumeState ?? row.resume_state)}::jsonb
    WHERE id = ${row.id}::uuid`)
  if (kelpieTerminal(row.state)) await onTerminal(tx, { ...row, waiter_registered_at: new Date(),
    wait_run_id: waiter?.runId ?? row.run_id, resume_state: waiter?.resumeState ?? row.resume_state })
}
