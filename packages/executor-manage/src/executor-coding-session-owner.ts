import { persistentCodingSource, capturedExecutorSourcesWithdrawn } from '@nessie/runtime'
import { executorCodingSessionOwnerKey, type ExecutorCodingSessionOwner } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorCodingSessionsFactsSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner, executorPrivateOwnerReceiptMatches,
  type PreparedExecutorPrivateSessionOwner } from './executor-private-session-owner.js'

import { isLocalTicketAgent, localTicketCodingOwner, assertLocalTicketCodingOperation } from './executor-local-ticket-coding.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import {
  isStandingBinding,
  standingBindingContextId,
  standingProgramRefusal,
  standingStartRefusal,
} from './executor-standing-policy-fence.js'

/**
 * Who may drive the executor's built-in coding-sessions bridge
 * (docs/executor-protocol/host-coding-sessions.md). A coding agent it runs
 * acts with the host OS user's full authority — their files, their git and
 * SSH credentials, their Claude or ChatGPT login — so an `mcp.call` to it,
 * and an `mcp.tools` listing of it, is allowed only on a **private** executor
 * and only for a binding made for that executor's **pairing owner**. Anyone
 * else entitled to a shared executor would otherwise drive its owner's
 * subscription and disk.
 *
 * The rule is checked where every command is created and again where the
 * daemon collects it, from the binding's own provenance: the consumed
 * availability candidate names the person, never anything the model sent.
 * The same check pins the payload's `owner` — the worker stamps it for the
 * bridge from that candidate, and no other server ever gets one.
 */

export { executorCodingSessionOwnerKey, type ExecutorCodingSessionOwner } from '@nessie/db'

type ExecutorOwnership = {
  id?: string
  pairingOwnerUserId: string
  scopeKind: 'private' | 'project' | 'organization'
}

type OwnerClient = PrismaClient | Prisma.TransactionClient

type OriginalOwnerAuthority = {
  actor: AuthorizedActionContext; receipt: PreparedExecutorPrivateSessionOwner | null; executorId: string
}
export const executorCodingSessionsAllowed = (executor: ExecutorOwnership, actorUserId: string,
  original?: OriginalOwnerAuthority,
): boolean => executor.scopeKind === 'private' && executor.pairingOwnerUserId === actorUserId
  && Boolean(original && executorPrivateOwnerReceiptMatches(
    original.receipt, original.actor, original.executorId, actorUserId))

/** The reviewed bridge's server name, when the bound revision offers it. */
export const reviewedCodingSessionsServer = (descriptor: unknown): string | null => {
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(
    (descriptor as { codingSessions?: unknown } | null | undefined)?.codingSessions,
  )
  return facts.success ? facts.data.serverName : null
}

const ownerOnlyRefusal = (executor: ExecutorOwnership): ExecutorError => new ExecutorError(
  EXECUTOR_ERROR_CODES.CODING_SESSIONS_OWNER_ONLY,
  executor.scopeKind === 'private'
    ? 'Coding sessions on this machine act as the person who paired it — with their files, their git and SSH '
      + 'credentials and their coding-agent login — so only that person can drive them, and this run was started '
      + 'by someone else.'
    : 'Coding sessions act as the machine’s owner — with their files, their git and SSH credentials and their '
      + 'coding-agent login — so they run only on a private executor, driven by the person who paired it. This '
      + 'executor is shared, so no run can drive its coding sessions.',
)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Exactly the expected owner: the same ids, the same context or none, and nothing else. */
const sameOwner = (stamped: unknown, expected: ExecutorCodingSessionOwner | undefined): boolean => {
  if (expected === undefined) return stamped === undefined
  return isRecord(stamped)
    && Object.keys(stamped).length === (expected.contextId === undefined ? 2 : 3)
    && stamped.agentId === expected.agentId
    && stamped.actorUserId === expected.actorUserId
    && stamped.contextId === expected.contextId
}

export type ExecutorMcpCallAuthority = {
  originalOwner?: OriginalOwnerAuthority
  codingSessionsServer: string | null
  executor: ExecutorOwnership
  operationKey: string
  /**
   * The binding's consumed candidate — the agent and the person it was made
   * for — and the work context the binding pins, when it pins one. A payload
   * naming a context the binding does not pin is refused like any other owner.
   */
  owner: ExecutorCodingSessionOwner
}

/**
 * Refuses an `mcp.call` to the bridge the rule does not allow — whatever the
 * revision says, the reserved name is always the bridge's — and an
 * `mcp.tools` listing of it too, which would start the bridge and read its
 * catalog; and any payload whose `owner` is not exactly the binding's:
 * present for a call to the reviewed bridge, absent for every other call and
 * for every listing.
 */
export const assertExecutorMcpCallAllowed = (
  authority: ExecutorMcpCallAuthority,
  payload: Record<string, unknown>,
): void => {
  if (authority.operationKey !== 'mcp.call' && authority.operationKey !== 'mcp.tools') return
  const server = isRecord(payload.args) && typeof payload.args.server === 'string' ? payload.args.server : null
  const bridge = server !== null
    && (server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME
      || server === authority.codingSessionsServer
      || server === 't3-code')
  if (bridge && !executorCodingSessionsAllowed(
    authority.executor, authority.owner.actorUserId, authority.originalOwner)) {
    throw ownerOnlyRefusal(authority.executor)
  }
  const expected = authority.operationKey === 'mcp.call' && server !== null && server === authority.codingSessionsServer
    ? authority.owner
    : undefined
  if (!sameOwner(payload.owner, expected)) {
    throw new ExecutorError(
      EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
      expected
        ? 'A call to the coding-sessions bridge must carry the owner its binding was made for.'
        : 'Only a call to the coding-sessions bridge carries an owner.',
    )
  }
}

/** The same check, reading its facts from the binding and its consumed candidate. */
export const assertExecutorMcpCallPayload = async (
  prisma: OwnerClient,
  bindingId: string,
  payload: Record<string, unknown>,
  actorContext?: AuthorizedActionContext,
): Promise<void> => {
  const binding = await prisma.executorBinding.findUnique({
    where: { id: bindingId },
    select: {
      humanAuthority: true, runId: true,
      codingSessionOwnerKey: true,
      originalOwnerGeneration: true,
      candidateHandleDigest: true,
      executorId: true,
      capabilityRevision: { select: { descriptor: true } },
      executor: { select: { pairingOwnerUserId: true, scopeKind: true,
        organization: { select: { externalOrgId: true } } } },
      operationKey: true,
      standingPolicyId: true,
      ticketWorkId: true,
      ticketWork: { select: { project: { select: { ticketIsolation: { select: { machineId: true } } } } } },
    },
  })
  if (!binding) return
  const mcp = binding.operationKey === 'mcp.call' || binding.operationKey === 'mcp.tools'
  if (!mcp && !isStandingBinding(binding)) return
  const codingSessionsServer = reviewedCodingSessionsServer(binding.capabilityRevision.descriptor)
  const isolated = binding.ticketWork?.project.ticketIsolation
  if (isolated && (isolated.machineId !== binding.executorId || !codingSessionsServer
    || !isRecord(payload.args) || payload.args.server !== codingSessionsServer)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'Ticket coding access is no longer available.')
  }
  // A standing binding reaches the coding-sessions bridge and nothing else.
  const program = standingProgramRefusal(binding, codingSessionsServer, payload)
  if (program) throw new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID, program)
  if (!mcp) return
  const candidate = await prisma.executorAvailabilityCandidate.findUnique({
    where: { handleDigest: binding.candidateHandleDigest },
    select: { actorUserId: true, agentId: true },
  })
  if (!candidate) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'Executor binding provenance is no longer available.')
  }
  // The ticket's own context, for a binding a standing policy made; none
  // otherwise. Its starts keep to the host profile the author confirmed.
  const contextId = await standingBindingContextId(prisma, binding)
  const refusal = await standingStartRefusal(prisma, binding, payload)
  if (refusal) throw new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID, refusal)
  // Consume the captured owner only inside this binding's reviewed bridge. Command attribution stays with the agent.
  const args = isRecord(payload.args) ? payload.args : {}
  if (codingSessionsServer && args.server === codingSessionsServer && isLocalTicketAgent(actorContext)) {
    if (payload.runId !== binding.runId || binding.ticketWorkId !== actorContext.actionContext.ticketWorkId) {
      throw ownerOnlyRefusal(binding.executor)
    }
    const access = await localTicketCodingOwner(prisma, actorContext, { bindingId, runId: binding.runId,
      executorId: binding.executorId })
    await assertLocalTicketCodingOperation(prisma, access, actorContext.actionContext.ticketWorkId, args)
    assertExecutorMcpCallAllowed({ originalOwner: access, codingSessionsServer, executor: binding.executor,
      operationKey: binding.operationKey, owner: access.owner }, payload)
    return
  }
  const receipt = actorContext
    ? await prepareExecutorPrivateSessionOwner(prisma, actorContext, binding.executorId) : null
  const original = actorContext
    ? await consumeExecutorPrivateSessionOwner(prisma, actorContext, binding.executorId, receipt) : null
  const serverName = isRecord(payload.args) ? payload.args.server : null
  if ((serverName === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME || serverName === codingSessionsServer)
    && (!original || original.generationId !== binding.originalOwnerGeneration)) {
    throw ownerOnlyRefusal(binding.executor)
  }
  assertExecutorMcpCallAllowed({
    ...(actorContext ? { originalOwner: { actor: actorContext, receipt, executorId: binding.executorId } } : {}),
    codingSessionsServer,
    executor: binding.executor,
    operationKey: binding.operationKey,
    owner: { actorUserId: candidate.actorUserId, agentId: candidate.agentId, ...(contextId ? { contextId } : {}) },
  }, payload)
  const server = isRecord(payload.args) ? payload.args.server : null
  const expectedKey = executorCodingSessionOwnerKey(binding.executorId, { actorUserId: candidate.actorUserId,
    agentId: candidate.agentId, ...(contextId ? { contextId } : {}) })
  if (binding.operationKey === 'mcp.call' && codingSessionsServer !== null && server === codingSessionsServer
    && (binding.codingSessionOwnerKey && binding.codingSessionOwnerKey !== expectedKey
      || binding.executor.organization.externalOrgId && !binding.codingSessionOwnerKey)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
      'The original coding-session namespace is unavailable. Select the computer again.')
  }
  if (binding.operationKey === 'mcp.call' && codingSessionsServer !== null && server === codingSessionsServer
    && binding.executor.organization.externalOrgId) {
    const source = persistentCodingSource(binding.humanAuthority)
    if (!source || !await prisma.executorCodingSessionSource.findFirst({ where: {
      executorId: binding.executorId, ownerKey: expectedKey, sourceDigest: source.sourceDigest, withdrawnAt: null },
    select: { id: true } })
      || await capturedExecutorSourcesWithdrawn(prisma, [{ humanAuthority: binding.humanAuthority }], new Date())) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
        'The original persistent coding source is unavailable. Select the computer again.')
    }
  }
  if (binding.operationKey === 'mcp.call' && codingSessionsServer !== null && server === codingSessionsServer
    && await prisma.executorCodingSessionCloseRequest.findFirst({ where: {
      executorId: binding.executorId, resolvedAt: null, reason: 'access_revoked',
      ownerKey: executorCodingSessionOwnerKey(binding.executorId, { actorUserId: candidate.actorUserId,
        agentId: candidate.agentId, ...(contextId ? { contextId } : {}) }),
    }, select: { id: true } })) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
      'The machine must confirm the withdrawn coding sessions are closed before this namespace can be used again.')
  }
}
