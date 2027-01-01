import type { PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  ExecutorCodingSessionsFactsSchema,
  freshExecutorCodingModelCatalog,
  type AuthorizedActionContext,
  type ExecutorSessionStartUnavailableReason,
  type ExecutorSessionStartOptions,
} from '@nessie/schemas'

import { requireHumanActor } from './executor-access.js'
import { latestActiveCapabilityRevision } from './executor-access-mutations.js'
import { resolveExecutorAvailabilityCandidates } from './executor-availability-resolution.js'
import { parseCodingBridgeDocument } from './executor-coding-bridge-answer.js'
import { reportedCodingModelCatalog } from './executor-coding-model-catalog.js'
import { readExecutorCommandResult } from './executor-command-results.js'
import { WITHHELD_EXECUTOR_SESSION_RESULT } from './executor-session-result-authority.js'
import { EXECUTOR_LOCAL_APPS_OPERATION_KEYS } from './executor-conversation-lease.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

/**
 * The control plane's half of a person's Codex start from Dev
 * (docs/standards/dev-section.md → "Starting a session"). The start itself is
 * an ordinary launch of the person's Personal Assistant onto this computer with
 * the start call prepared; these are the reads around it: who may ask, what
 * the computer offers, the one availability choice the launch binds, and what
 * came of the call.
 */

/** The agent's start tool (`worker/src/run/coding-session-tools.ts`), which the prepared call names. */
export const CODING_SESSION_START_TOOL_NAME = 'coding_session_start' as const

const notFound = () => new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor not found.')

/**
 * The computer, for its pairing owner only, inside the selected team: a
 * private machine whose sessions act as that person. Anyone else is told it
 * does not exist, as every coding-session route tells them.
 */
export const readExecutorSessionStartFacts = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
): Promise<ExecutorSessionStartOptions> => {
  const userId = requireHumanActor(actor)
  if (!userId) throw notFound()
  const executor = await prisma.executor.findFirst({
    where: {
      AND: [await executorInSelectedTeamWhere(prisma, actor.tenant)],
      id: executorId, organizationId: actor.tenant.organizationId, pairingOwnerUserId: userId,
      removedAt: null, scopeKind: 'private',
    },
    select: { ownerPausedAt: true, status: true, localMcp: true },
  })
  if (!executor) throw notFound()
  if (await prisma.devTicketIsolation.count({ where: { machineId: executorId } })) {
    return { rootNames: [], unavailable: 'coding_sessions_off' }
  }
  const latest = await latestActiveCapabilityRevision(prisma, executorId)
  const facts = ExecutorCodingSessionsFactsSchema.safeParse(
    (latest?.descriptor as { codingSessions?: unknown } | null | undefined)?.codingSessions,
  )
  const reported = facts.success ? reportedCodingModelCatalog(executor.localMcp, facts.data.configDigest) : undefined
  const modelCatalog = reported && (freshExecutorCodingModelCatalog(reported, reported.configDigest) ?? {
    ...reported,
    providers: Object.fromEntries(Object.keys(reported.providers).map(agent => [agent, { status: 'unknown' as const }])),
  })
  const unavailable: ExecutorSessionStartUnavailableReason | null = executor.status !== 'online'
    ? 'computer_offline'
    : executor.ownerPausedAt ? 'computer_paused'
    : !facts.success ? 'coding_sessions_off'
    : !facts.data.agents.includes('codex') && !modelCatalog?.providers.claude ? 'codex_missing'
    : facts.data.rootNames.length === 0 ? 'roots_missing'
    : null
  return { rootNames: unavailable || !facts.success ? [] : facts.data.rootNames, unavailable,
    ...(!unavailable && modelCatalog ? { modelCatalog } : {}) }
}

/**
 * The one availability choice for the agent on this computer, with both halves
 * of the local-apps pair — exactly what Run on executor binds. No grant is
 * made here: an agent the owner has not given this computer has no choice,
 * and the start says so.
 */
export const resolveExecutorSessionStartCandidate = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: { agentId: string; executorId: string },
): Promise<{ handle: string } | { reason: ExecutorSessionStartUnavailableReason }> => {
  const operationKeys = [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS]
  const availability = await resolveExecutorAvailabilityCandidates(prisma, actor, {
    agentId: input.agentId, executorId: input.executorId, operationKeys,
  })
  const candidate = availability.candidates.find((entry) => (
    operationKeys.every((key) => entry.operationKeys.includes(key))
  ))
  if (candidate) return { handle: candidate.handle }
  const reasons = new Set(availability.explanations.map((entry) => entry.reason))
  return {
    reason: reasons.has('executor_offline') ? 'computer_offline'
      : reasons.has('owner_paused') ? 'computer_paused'
      : 'assistant_no_access',
  }
}

export type ExecutorSessionStartOutcome =
  | { state: 'starting' | 'waiting_approval' }
  | { sessionId: string; state: 'started' }
  | { code: string; state: 'refused' }

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u
const CODE = /^[A-Za-z0-9_]{1,100}$/u
const CONTINUATIONS = 8
const ENDED = new Set(['completed', 'failed', 'cancelled'])

const refusedWith = (code: unknown): ExecutorSessionStartOutcome =>
  ({ code: typeof code === 'string' && CODE.test(code) ? code : 'refused', state: 'refused' })

/**
 * What came of a start, read from the run its message started and the runs
 * that continue it (an approval's continuation re-issues the same call): the
 * start call's command result names the session, or the bridge's or the
 * lane's refusal. A run that ended without one did not start a session, and
 * the assistant's own reply in the conversation says why.
 */
export const readExecutorSessionStartOutcome = async (
  prisma: PrismaClient, encryption: EncryptionKeyRingInput, triggerMessageId: string, reader: AuthorizedActionContext,
): Promise<ExecutorSessionStartOutcome> => {
  const runs: Array<{ id: string; status: string }> = []
  let next = await prisma.run.findFirst({
    where: { triggerMessageId }, orderBy: { createdAt: 'asc' }, select: { id: true, status: true },
  })
  while (next && runs.length < CONTINUATIONS) {
    runs.push(next)
    next = await prisma.run.findFirst({
      where: { continuationOfRunId: next.id }, orderBy: { createdAt: 'asc' }, select: { id: true, status: true },
    })
  }
  const last = runs.at(-1)
  if (!last) return { state: 'starting' }
  const call = await prisma.toolCall.findFirst({
    where: {
      executorCommand: { isNot: null }, parentToolCallId: null,
      runId: { in: runs.map((run) => run.id) }, toolName: CODING_SESSION_START_TOOL_NAME,
    },
    orderBy: { startedAt: 'desc' },
    select: { executorCommand: { select: { id: true, state: true, binding: { select: { executorId: true } } } } },
  })
  const command = call?.executorCommand
  if (command?.state === 'unknown_outcome') return { code: 'outcome_unknown', state: 'refused' }
  const document = command ? await readExecutorCommandResult(prisma, encryption, command.id, reader) : null
  // The Computer may already have launched the session. Keep retries on the original request.
  if (document?.code === WITHHELD_EXECUTOR_SESSION_RESULT.code) return { code: 'outcome_unknown', state: 'refused' }
  if (document) {
    const answer = parseCodingBridgeDocument(document)
    if (answer.kind === 'answer') {
      const sessionId = answer.body.sessionId
      if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) return refusedWith(undefined)
      // The command can finish before the daemon publishes its first inventory.
      // Keep the start open until the destination page can resolve that session.
      const indexed = await prisma.executorHostSession.findUnique({
        where: { executorId_sessionId: { executorId: command!.binding.executorId, sessionId } },
        select: { sessionId: true },
      })
      return indexed ? { sessionId, state: 'started' } : { state: 'starting' }
    }
    return refusedWith(answer.kind === 'bridge_error' ? answer.code : document.code)
  }
  if (last.status === 'waiting_approval') return { state: 'waiting_approval' }
  return ENDED.has(last.status) ? { code: 'not_started', state: 'refused' } : { state: 'starting' }
}
