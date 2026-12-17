import { IndependentRunAdmissionError, lockRunTriggerContributors, projectOwningTeamId } from '@nessie/db'
import { isolatedTicketPayload } from './dev-ticket-isolation.js'
import { resolveTicketMachineWork } from './executor-ticket-binding.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { ExecutorCodingSessionsFactsSchema, ExecutorCodingSessionAuthoritySchema, ExecutorCodingSessionOperationSchema,
  type AuthorizedActionContext, type ExecutorCodingSessionAuthority,
  type ExecutorManagedSessionEvidence } from '@nessie/schemas'
import { executorPrivateSessionOwnerScope } from './executor-private-session-owner.js'
import { ticketWorkSessionOriginsOf } from './ticket-work-session-origins.js'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'

type Client = PrismaClient | Prisma.TransactionClient
const denied = () => new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
  'Original session authority is unavailable. Select an admitted session.')
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const cursorSchema = z.tuple([z.literal(1), z.string().uuid(), z.string().uuid(), z.string(),
  z.string(), z.string().uuid()])
const filterSchema = z.object({ provider: z.enum(['claude', 'codex', 'terminal']).optional(),
  search: z.string().min(1).max(200).optional() }).strict()
// Unbound local commands have no route capable of renewing a host effect permit.
async function requireBoundIsolation(db: Client, executorId: string, payload: Record<string, unknown>) {
  if (record(payload.args) && ['session_start', 'session_send'].includes(String(payload.args.tool))
    && await db.devTicketIsolation.count({ where: { machineId: executorId } })) throw denied()
}

const readOperations = new Set(['session_list', 'session_status', 'session_question_status', 'terminal_read'])

const bindingFor = (db: Client, bindingId: string) => db.executorBinding.findUnique({ where: { id: bindingId },
  include: { capabilityRevision: true, executor: { include: { organization: { select: { externalOrgId: true } } } } } })
const codingPayload = (binding: Awaited<ReturnType<typeof bindingFor>>, payload: Record<string, unknown>) =>
  binding?.operationKey === 'mcp.call' && record(payload.args)
    && payload.args.server === reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)

const evidence = (row: { executorId: string; generationId: string; ownerKey: string;
  sessionId: string; commandId: string; evidenceDigest: string }): ExecutorManagedSessionEvidence => ({
  kind: 'managed_start', executorId: row.executorId, originalOwnerGeneration: row.generationId,
  ownerKey: row.ownerKey, sessionId: row.sessionId, startCommandId: row.commandId, evidenceDigest: row.evidenceDigest,
})

/** Both signed question operations are restricted to this run's current ticket and its recorded role. */
const requireTicketQuestionScope = async (db: Client, binding: NonNullable<Awaited<ReturnType<typeof bindingFor>>>,
  payload: Record<string, unknown>, actor?: AuthorizedActionContext): Promise<void> => {
  const args = record(payload.args) ? payload.args : {}
  if (args.tool !== 'session_question_answer' && args.tool !== 'session_question_status') return
  const target = record(args.arguments) ? args.arguments : {}
  const descriptor = binding.capabilityRevision.descriptor
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(record(descriptor) ? descriptor.codingSessions : null)
  if (!facts.success || !facts.data.ticketQuestions || !binding.ticketWorkId || !actor?.tenant.teamId
    || typeof target.sessionId !== 'string' || !['implementer', 'reviewer'].includes(String(target.role))) throw denied()
  // Delivery re-admits the original computer owner. Ticket identity comes from the
  // binding's kickoff/run and the recorded origin, never a transient actor purpose.
  const work = await resolveTicketMachineWork(db, binding.runId, binding.ticketWorkId)
  const owner = record(payload.owner) ? payload.owner : {}
  if (!work || owner.agentId !== work.agentId || work.organizationId !== actor.tenant.organizationId
    || await projectOwningTeamId(db, work.projectId) !== actor.tenant.teamId) throw denied()
  const session = await db.agentTicketWork.findFirst({ where: { id: work.id, sessionIds: { has: target.sessionId } },
    select: { sessionOrigins: true } })
  const origin = ticketWorkSessionOriginsOf(session?.sessionOrigins)[target.sessionId]
  if (origin?.executorId !== binding.executorId || (origin.role ?? 'implementer') !== target.role) throw denied()
}

/**
 * The computer's authority describes where a provider session may run. A new
 * agent session also requires the binding's current Nessie Trigger lineage.
 * A compare-mode or grandfathered Run without retained Trigger evidence cannot start one.
 */
const requireCodingStartAdmission = async (
  db: Client, runId: string, payload: Record<string, unknown>,
): Promise<void> => {
  const args = record(payload.args) ? payload.args : {}
  if (args.tool !== 'session_start') return
  if (!record(args.arguments)) throw denied()
  if (args.arguments.agent === 'terminal') return
  try {
    await lockRunTriggerContributors(db, runId)
  } catch (error) {
    if (error instanceof IndependentRunAdmissionError) throw denied()
    throw error
  }
  const [receipt] = await db.$queryRaw<{ verified: boolean }[]>`
    SELECT verified FROM independent_run_admission_receipts
    WHERE run_id = ${runId}::uuid AND cardinality(trigger_delivery_ids) > 0 FOR SHARE
  `
  if (!receipt?.verified) throw denied()
}

/** Creation alone chooses a page. Delivery must validate that original selection without replacing it. */
export const stampExecutorSessionCommandAuthority = async (
  db: Client, bindingId: string, commandId: string, payload: Record<string, unknown>, actor?: AuthorizedActionContext,
  isolation?: { resolve?: (ref: string) => Promise<string | null>; reviewer: boolean },
): Promise<Record<string, unknown>> => {
  const binding = await bindingFor(db, bindingId)
  if (!binding) return payload
  if (!codingPayload(binding, payload)) {
    await isolatedTicketPayload(db, binding, payload)
    return payload
  }
  await requireCodingStartAdmission(db, binding.runId, payload)
  await requireTicketQuestionScope(db, binding, payload, actor)
  if (payload.codingSessionAuthority !== undefined) throw denied()
  payload = await isolatedTicketPayload(db, binding, payload, isolation ?? { reviewer: false })
  if (binding.executor.organization.externalOrgId === null) {
    await requireBoundIsolation(db, binding.executorId, payload)
    return payload
  }
  const owner = actor ? await executorPrivateSessionOwnerScope(db, actor, binding.executorId) : null
  if (!owner?.generationId || binding.originalOwnerGeneration !== owner.generationId
    || !binding.codingSessionOwnerKey) {
    throw denied()
  }
  const args = payload.args as Record<string, unknown>
  const operation = ExecutorCodingSessionOperationSchema.safeParse(args.tool)
  if (!operation.success || ['session_view', 'session_user_action', 'session_answer'].includes(operation.data)
    || !record(args.arguments)) throw denied()
  const key = binding.codingSessionOwnerKey
  const scope = { executorId: binding.executorId, generationId: owner.generationId, ownerKey: key }
  let admissions: ExecutorManagedSessionEvidence[] = [], nextCursor: string | undefined
  let filter: z.infer<typeof filterSchema> = {}
  if (operation.data === 'session_list') {
    const parsed = z.object({ provider: filterSchema.shape.provider, search: filterSchema.shape.search,
      cursor: z.string().min(1).max(512).optional(), managedOnly: z.literal(true).optional(),
    }).strict().safeParse(args.arguments)
    if (!parsed.success) throw denied()
    filter = filterSchema.parse({ ...(parsed.data.provider ? { provider: parsed.data.provider } : {}),
      ...(parsed.data.search ? { search: parsed.data.search } : {}) })
    let after: string | undefined
    if (parsed.data.cursor) {
      let decoded: unknown
      try { decoded = JSON.parse(Buffer.from(parsed.data.cursor, 'base64url').toString('utf8')) } catch { throw denied() }
      const cursor = cursorSchema.safeParse(decoded)
      if (!cursor.success || cursor.data[1] !== scope.executorId || cursor.data[2] !== scope.generationId
        || cursor.data[3] !== key || cursor.data[4] !== JSON.stringify(filter)) throw denied()
      after = cursor.data[5]
    }
    const rows = await db.$queryRaw<Array<{ executorId: string; generationId: string; ownerKey: string;
      sessionId: string; commandId: string; evidenceDigest: string }>>(Prisma.sql`
      SELECT a.executor_id AS "executorId", a.generation_id AS "generationId", a.owner_key AS "ownerKey",
        a.session_id AS "sessionId", a.command_id AS "commandId", a.evidence_digest AS "evidenceDigest"
      FROM executor_private_session_admissions a JOIN executor_host_sessions s
        ON s.executor_id = a.executor_id AND s.session_id = a.session_id AND s.owner_key = a.owner_key
      WHERE a.executor_id = ${scope.executorId}::uuid AND a.generation_id = ${scope.generationId}::uuid
        AND a.owner_key = ${key}
        ${after ? Prisma.sql`AND a.session_id > ${after}::uuid` : Prisma.empty}
        ${filter.provider ? Prisma.sql`AND s.agent = ${filter.provider}` : Prisma.empty}
        ${filter.search ? Prisma.sql`AND POSITION(LOWER(${filter.search}) IN LOWER(s.title)) > 0` : Prisma.empty}
      ORDER BY a.session_id ASC LIMIT 33 FOR SHARE OF a, s`)
    admissions = rows.slice(0, 32).map(evidence)
    if (rows.length > 32) nextCursor = Buffer.from(JSON.stringify([1, scope.executorId, scope.generationId,
      key, JSON.stringify(filter), admissions.at(-1)!.sessionId])).toString('base64url')
  } else if (operation.data !== 'session_start') {
    const target = z.string().uuid().safeParse(args.arguments.sessionId)
    if (!target.success) throw denied()
    const row = await db.executorPrivateSessionAdmission.findFirst({ where: { ...scope, sessionId: target.data } })
    if (!row) throw denied()
    admissions = [evidence(row)]
  }
  const now = Date.now()
  const authority = ExecutorCodingSessionAuthoritySchema.parse({ version: 1, executorId: scope.executorId,
    originalOwnerGeneration: owner.generationId, ownerKey: key, commandId, operation: operation.data,
    purpose: readOperations.has(operation.data) ? 'read' : 'control', issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30_000).toISOString(), connectionEpoch: owner.connectionEpoch,
    authorizationRevision: owner.authorizationRevision, filter, admissions, ...(nextCursor ? { nextCursor } : {}) })
  return { ...payload, codingSessionAuthority: authority }
}

/** Fresh custody and each ORIGINAL selected row, never a replacement page, under the effect transaction. */
export const verifyExecutorSessionCommandAuthority = async (
  db: Client, bindingId: string, commandId: string, payload: Record<string, unknown>, actor?: AuthorizedActionContext,
): Promise<ExecutorCodingSessionAuthority | null> => {
  const binding = await bindingFor(db, bindingId)
  if (!binding) return null
  if (!codingPayload(binding, payload)) {
    await isolatedTicketPayload(db, binding, payload)
    return null
  }
  await requireCodingStartAdmission(db, binding.runId, payload)
  await requireTicketQuestionScope(db, binding, payload, actor)
  await isolatedTicketPayload(db, binding, payload)
  if (binding.executor.organization.externalOrgId === null) {
    await requireBoundIsolation(db, binding.executorId, payload)
    if (payload.codingSessionAuthority !== undefined) throw denied()
    return null
  }
  const parsed = ExecutorCodingSessionAuthoritySchema.safeParse(payload.codingSessionAuthority)
  const owner = actor ? await executorPrivateSessionOwnerScope(db, actor, binding.executorId) : null
  const args = record(payload.args) ? payload.args : {}
  if (!parsed.success || !owner?.generationId || parsed.data.commandId !== commandId
    || parsed.data.operation !== args.tool || parsed.data.executorId !== binding.executorId
    || parsed.data.originalOwnerGeneration !== owner.generationId
    || parsed.data.originalOwnerGeneration !== binding.originalOwnerGeneration
    || parsed.data.ownerKey !== binding.codingSessionOwnerKey
    || parsed.data.authorizationRevision !== owner.authorizationRevision
    || parsed.data.connectionEpoch !== owner.connectionEpoch) throw denied()
  const selected = parsed.data
  if (selected.operation !== 'session_list' && selected.operation !== 'session_start'
    && (!record(args.arguments) || args.arguments.sessionId !== selected.admissions[0]?.sessionId)) throw denied()
  for (const row of selected.admissions) {
    await db.$queryRaw(Prisma.sql`SELECT session_id FROM executor_private_session_admissions
      WHERE executor_id = ${row.executorId}::uuid AND session_id = ${row.sessionId}::uuid FOR SHARE`)
    if (!await db.executorPrivateSessionAdmission.findFirst({ where: { executorId: row.executorId,
      generationId: row.originalOwnerGeneration, sessionId: row.sessionId, ownerKey: row.ownerKey,
      commandId: row.startCommandId, evidenceDigest: row.evidenceDigest } })) throw denied()
  }
  return selected
}
