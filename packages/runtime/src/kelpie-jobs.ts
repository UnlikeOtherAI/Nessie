import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { KelpieCommandSchema, KelpieOwnerSchema, KELPIE_LIVENESS_MS,
  type KelpieCommand, type KelpieJob, type KelpieOwner, type AuthorizedActionContext,
  AuthorizedActionContextSchema } from '@nessie/schemas'
import { kelpieJobView, kelpieNotFound, kelpieOwnerMatches, kelpieTerminal, kelpieUnavailable,
  sealKelpie, openKelpie, type KelpieJobRecord, type KelpieStore, type KelpieTerminalHook } from './kelpie-records.js'
import type { EncryptionKeyRingInput } from './secret-crypto.js'
import { kelpieOperationCapability } from './kelpie-policy.js'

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
  const validatedCommand = KelpieCommandSchema.parse({ type: 'command', generation: randomUUID(), jobId: id, attemptId,
    seq: 1, deadline: input.deadline.toISOString(), operation: input.operation, tabId: input.tabId,
    tabVersion: input.tabVersion, input: input.input })
  const persistedInput = validatedCommand.input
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
        || JSON.stringify(openKelpie(ring, existing[0].input_ciphertext)) !== JSON.stringify(persistedInput)) {
        kelpieNotFound()
      }
      return kelpieJobView(ring, existing[0])
    }
    const requester = await tx.user.findFirst({ where: { id: input.requesterUserId,
      uoaSub: input.owner.subject }, select: { id: true } })
    const binding = await tx.run.findFirst({ where: {
      id: input.runId, agentId: input.agentId, threadId: input.threadId,
      agent: { organizationId: input.organizationId },
      thread: { channel: { organizationId: input.organizationId, ...channelInTeamWhere(input.teamId) } },
      OR: [{ principalUserId: null }, { principalUserId: input.requesterUserId }],
      status: { in: ['running', 'pending'] }, cancelRequestedAt: null,
    }, select: { id: true } })
    if (!requester || !binding) kelpieNotFound()
    const device = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM kelpie_devices
      WHERE id = ${input.deviceId}::uuid AND owner_issuer = ${input.owner.issuer}
        AND owner_subject = ${input.owner.subject} AND revoked_at IS NULL
        AND (lifecycle = 'ready' OR (lifecycle = 'standby' AND ${input.operation === 'present'}))
        AND last_seen_at > now() - (${KELPIE_LIVENESS_MS} * interval '1 millisecond')
        AND ${kelpieOperationCapability(input.operation)} = ANY(capabilities)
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
        ${attemptId}::uuid, ${sealKelpie(ring, persistedInput)}, ${input.deadline}, ${input.requesterUserId}::uuid,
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
  scope: KelpieJobScope, options: { includeBrowserImage?: boolean } = {}): Promise<KelpieJob> => {
  const job = kelpieJobView(ring, await readKelpieJobRecord(db, scope))
  if (options.includeBrowserImage || !job.output) return job
  const image = job.operation === 'control' ? await readKelpieImageReference(db as PrismaClient, job.id) : null
  return { ...job, output: sanitizeKelpieOutput(job.output, job.operation,
    image ? new Set([image.attachmentId]) : new Set()) }
}
const isSafeKelpieImageReference = (value: Record<string, unknown>): boolean => value.type === 'image'
  && typeof value.attachmentId === 'string' && typeof value.mimeType === 'string'
  && typeof value.byteLength === 'number'
  && Object.keys(value).every(key => ['type', 'attachmentId', 'mimeType', 'byteLength'].includes(key))
const containsUnsafeKelpieImage = (value: unknown, trustedImageAttachmentIds: ReadonlySet<string>): boolean => {
  if (Array.isArray(value)) return value.some(item => containsUnsafeKelpieImage(item, trustedImageAttachmentIds))
  if (!value || typeof value !== 'object') return false
  const object = value as Record<string, unknown>
  if (object.type === 'image') return !isSafeKelpieImageReference(object)
    || !trustedImageAttachmentIds.has(object.attachmentId as string)
  if ('image' in object && (!object.image || typeof object.image !== 'object'
    || !isSafeKelpieImageReference(object.image as Record<string, unknown>)
    || !trustedImageAttachmentIds.has(
      (object.image as Record<string, unknown>).attachmentId as string,
    ))) return true
  const screenshot = object.screenshot
  if ('screenshot' in object && (!screenshot || typeof screenshot !== 'object'
    || !isSafeKelpieImageReference(screenshot as Record<string, unknown>)
    || !trustedImageAttachmentIds.has(
      (screenshot as Record<string, unknown>).attachmentId as string,
    ))) return true
  const mimeType = typeof object.mimeType === 'string' ? object.mimeType
    : typeof object.contentType === 'string' ? object.contentType : ''
  if (mimeType.toLowerCase().startsWith('image/')
    && ('data' in object || 'base64' in object || 'bytes' in object)) return true
  return Object.values(object).some(item => containsUnsafeKelpieImage(item, trustedImageAttachmentIds))
}
/** Remove raw pixels before either API DTOs or model context can observe job output. */
export const sanitizeKelpieOutput = (
  output: Record<string, unknown>, operation: KelpieJob['operation'],
  trustedImageAttachmentIds: ReadonlySet<string> = new Set(),
): Record<string, unknown> => {
  if (!containsUnsafeKelpieImage(output, trustedImageAttachmentIds)) return output
  const message = 'Kelpie image pixels were withheld because they were not presented as an accounted image.'
  return operation === 'control'
    ? { response: { version: 1, ok: false, error: { code: 'INVALID_RESULT', message, mayHaveCompleted: true } },
      resultWithheld: true }
    : { resultWithheld: true, error: message }
}
export type KelpieImageReference = { attachmentId: string; byteLength: number; mimeType: string }
export const readKelpieImageReference = async (
  prisma: PrismaClient,
  jobId: string,
): Promise<KelpieImageReference | null> => {
  const rows = await prisma.$queryRaw<Array<{ image_attachment_id: string | null; image_mime_type: string | null; image_byte_length: bigint | null;
    size_bytes: bigint | null }>>(Prisma.sql`SELECT j.image_attachment_id, j.image_mime_type, j.image_byte_length, a.size_bytes
      FROM kelpie_jobs j LEFT JOIN attachments a ON a.id = j.image_attachment_id
      WHERE j.id = ${jobId}::uuid AND j.image_attachment_id IS NOT NULL`)
  const row = rows[0]
  if (!row || !row.image_attachment_id || !row.image_mime_type) return null
  const size = row.image_byte_length ?? row.size_bytes
  if (size === null || size === undefined || size < 1n || size > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('The Kelpie screenshot attachment is unavailable.')
  }
  if (row.image_byte_length === null) await prisma.$executeRaw(Prisma.sql`UPDATE kelpie_jobs
    SET image_byte_length = ${size} WHERE id = ${jobId}::uuid AND image_byte_length IS NULL`)
  return { attachmentId: row.image_attachment_id, byteLength: Number(size), mimeType: row.image_mime_type }
}
/** A receipt's reference is presentation-only until it matches this job's persisted attachment link. */
export const trustedKelpieImageReference = async (prisma: PrismaClient, jobId: string,
  candidate: KelpieImageReference): Promise<KelpieImageReference | null> => {
  const stored = await readKelpieImageReference(prisma, jobId)
  return stored && stored.attachmentId === candidate.attachmentId && stored.byteLength === candidate.byteLength
    && stored.mimeType === candidate.mimeType ? stored : null
}
/** Cache the image reference with the encrypted result so later reads never need the pixels again. */
export const cacheKelpieImageReference = async (prisma: PrismaClient, ring: EncryptionKeyRingInput,
  jobId: string): Promise<KelpieImageReference> => prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`kelpie-job:${jobId}`}, 0))`)
    const refs = await tx.$queryRaw<Array<{ image_attachment_id: string | null; image_mime_type: string | null; image_byte_length: bigint | null;
      size_bytes: bigint | null; result_ciphertext: string | null }>>(Prisma.sql`
      SELECT j.image_attachment_id, j.image_mime_type, j.image_byte_length, a.size_bytes, j.result_ciphertext
      FROM kelpie_jobs j
      LEFT JOIN attachments a ON a.id = j.image_attachment_id
      WHERE j.id = ${jobId}::uuid AND j.image_attachment_id IS NOT NULL FOR UPDATE OF j`)
    const row = refs[0]
    if (!row || !row.image_attachment_id || !row.image_mime_type) return kelpieNotFound()
    if (!row.result_ciphertext) return kelpieNotFound()
    const size = row.image_byte_length ?? row.size_bytes
    if (size === null || size === undefined || size < 1n || size > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('The Kelpie screenshot attachment is unavailable.')
    }
    const imageRef = { attachmentId: row.image_attachment_id, byteLength: Number(size), mimeType: row.image_mime_type }
    const result = openKelpie<{ output?: Record<string, unknown>; error?: string }>(ring, row.result_ciphertext)
    const output = result.output
    const response = output?.response
    if (!response || typeof response !== 'object' || Array.isArray(response)) kelpieNotFound()
    const envelope = response as Record<string, unknown>
    const value = envelope.value
    if (value && typeof value === 'object' && !Array.isArray(value)
      && typeof (value as Record<string, unknown>).data === 'string') {
      result.output = { ...output, response: { ...envelope, value: { type: 'image', ...imageRef } } }
      await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET result_ciphertext = ${sealKelpie(ring, result)}
        WHERE id = ${jobId}::uuid`)
    }
    if (row.image_byte_length === null) await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs
      SET image_byte_length = ${size} WHERE id = ${jobId}::uuid AND image_byte_length IS NULL`)
    return imageRef
  })
/** Worker-side claim used by FileService's upload transaction to make presentation idempotent. */
export const reserveKelpieImageAttachment = async (tx: Prisma.TransactionClient, jobId: string,
  attachmentId: string, mimeType: string): Promise<void> => {
  const updated = await tx.$executeRaw(Prisma.sql`UPDATE kelpie_jobs
    SET image_attachment_id = ${attachmentId}::uuid, image_mime_type = ${mimeType}
    WHERE id = ${jobId}::uuid AND image_attachment_id IS NULL`)
  if (updated !== 1) {
    throw Object.assign(new Error('Kelpie job image already reserved.'), { code: 'P2002' })
  }
}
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
      thread: { channel: { organizationId: row.organization_id, ...channelInTeamWhere(row.team_id) } } },
    select: { id: true } })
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
