import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import {
  CODING_SESSION_START_TOOL_NAME,
  EXECUTOR_ERROR_CODES,
  EXECUTOR_LOCAL_APPS_OPERATION_KEYS,
  ExecutorError,
  readExecutorSessionStartFacts,
  readExecutorSessionStartOutcome,
  resolveExecutorSessionStartCandidate,
} from '@nessie/executor-manage'
import { keyedDigest, keyedDigestMatches, type EncryptionKeyRingInput } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  ExecutorSessionStartBody,
  ExecutorSessionStartStatus,
} from '@nessie/schemas'
import { z } from 'zod'

import { launchExecutorRun, type ExecutorRunLaunchResult } from './executor-run-launch.js'
import { ensurePersonalAssistantBootstrap } from './personal-assistant.js'

/**
 * Dev's New session (docs/standards/dev-section.md → "Starting a session").
 *
 * The computer's pairing owner asks their own Personal Assistant, in its home
 * conversation, for a Codex session: a real message of theirs, launched
 * through `launchExecutorRun` onto exactly this computer — the composer's Run
 * on executor — with the start call prepared, so the worker runs it with its
 * own toolset, authorization and approval gates before the assistant reads the
 * answer. The session belongs to that assistant and that person, as one the
 * assistant starts when asked in chat. The request's id is the message's id,
 * so a retry finds the start it already made and never launches a second.
 */

const FINGERPRINT_PURPOSE = 'executor.session-start'

const StartRecordSchema = z.object({
  devSessionStart: z.object({ executorId: z.string().uuid(), fingerprint: z.string() }),
}).passthrough()

const fingerprintSource = (executorId: string, body: ExecutorSessionStartBody): string =>
  JSON.stringify([executorId, body.root, body.path ?? '', body.prompt, body.message,
    ...(body.agent || body.model || body.effort ? [body.agent ?? '', body.model ?? '', body.effort ?? ''] : [])])

const differentStart = () => new ExecutorError(EXECUTOR_ERROR_CODES.STATE_TRANSITION_INVALID,
  'That start was already made with different details.')
const unknownRoot = () => new ExecutorError(EXECUTOR_ERROR_CODES.COMMAND_PAYLOAD_INVALID,
  'That folder is not one this computer offers.')
const startNotFound = () => new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Start not found.')

type Deps = { encryption: EncryptionKeyRingInput; prisma: PrismaClient }

/** The person's own start message on this computer, in a conversation of the selected team. */
const findStart = async (prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string, id: string) => {
  const message = await prisma.message.findFirst({
    where: {
      id, role: 'user', userId: actor.actor.actorId,
      thread: { channel: {
        organizationId: actor.tenant.organizationId,
          ...channelInTeamWhere(selectedTeamIdOf(actor.tenant), teamViewerOf(actor)),
      } },
    },
    select: { metadata: true, thread: { select: { channelId: true } } },
  })
  const record = StartRecordSchema.safeParse(message?.metadata)
  if (!message || !record.success || record.data.devSessionStart.executorId !== executorId) return null
  return { channelId: message.thread.channelId, fingerprint: record.data.devSessionStart.fingerprint }
}

/**
 * Where a start stands. Asked only of the computer's pairing owner, every
 * time: a person who lost the computer since cannot read what became of it.
 */
export const readExecutorSessionStart = async (
  deps: Deps, actor: AuthorizedActionContext, executorId: string, id: string,
): Promise<ExecutorSessionStartStatus> => {
  await readExecutorSessionStartFacts(deps.prisma, actor, executorId)
  const start = await findStart(deps.prisma, actor, executorId, id)
  if (!start) throw startNotFound()
  const outcome = await readExecutorSessionStartOutcome(deps.prisma, deps.encryption, id, actor)
  return { ...outcome, channelId: start.channelId, id }
}

const unavailable = (id: string, reason: Extract<ExecutorSessionStartStatus, { state: 'unavailable' }>['reason']) =>
  ({ id, reason, state: 'unavailable' as const })

export const startExecutorSession = async (
  deps: Deps, actor: AuthorizedActionContext, executorId: string, body: ExecutorSessionStartBody,
): Promise<{
  launched: Extract<ExecutorRunLaunchResult, { kind: 'launched' }> | null
  status: ExecutorSessionStartStatus
}> => {
  const { encryption, prisma } = deps
  const source = fingerprintSource(executorId, body)
  const replay = async () => {
    const prior = await findStart(prisma, actor, executorId, body.id)
    if (!prior) return null
    if (!keyedDigestMatches(encryption, FINGERPRINT_PURPOSE, source, prior.fingerprint)) throw differentStart()
    return readExecutorSessionStart(deps, actor, executorId, body.id)
  }
  const facts = await readExecutorSessionStartFacts(prisma, actor, executorId)
  const prior = await replay()
  if (prior) return { launched: null, status: prior }
  if (facts.unavailable) return { launched: null, status: unavailable(body.id, facts.unavailable) }
  if (!facts.rootNames.includes(body.root)) throw unknownRoot()
  const agent = body.agent ?? 'codex'
  if (body.agent || body.model || body.effort) {
    const provider = facts.modelCatalog?.providers[agent]
    const choice = provider?.status === 'listed' && provider.models.find(row =>
      body.model === undefined ? row.isDefault : row.selectable && row.id === body.model)
    if (!choice || (body.effort && !choice.efforts?.some(entry =>
      entry.level === body.effort && entry.selectable !== false))) {
      return { launched: null, status: unavailable(body.id, 'model_unavailable') }
    }
  }
  const home = await ensurePersonalAssistantBootstrap(prisma, {
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
  })
  const candidate = await resolveExecutorSessionStartCandidate(prisma, actor, { agentId: home.agentId, executorId })
  if ('reason' in candidate) return { launched: null, status: unavailable(body.id, candidate.reason) }
  const path = body.path?.trim()
  let launched: ExecutorRunLaunchResult
  try {
    launched = await launchExecutorRun(prisma, actor, {
      agentId: home.agentId,
      candidateHandle: candidate.handle,
      content: body.message,
      message: { id: body.id, metadata: {
        devSessionStart: { executorId, fingerprint: keyedDigest(encryption, FINGERPRINT_PURPOSE, source) },
      } },
      operationKeys: [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS],
      preparedToolCalls: [{
        arguments: { agent, root: body.root, ...(path ? { path } : {}), task: body.prompt,
          ...(body.model ? { model: body.model } : {}), ...(body.effort ? { effort: body.effort } : {}) },
        toolCallId: `dev-start:${body.id}`,
        toolName: CODING_SESSION_START_TOOL_NAME,
      }],
      threadId: home.threadId,
    })
  } catch (error) {
    // The same request, sent twice at once: the second message collides on
    // the id the first one took, and reads what the first one started.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const again = await replay()
      if (again) return { launched: null, status: again }
      throw differentStart()
    }
    throw error
  }
  if (launched.kind === 'thread_busy') {
    // The same request, sent twice at once, can also lose here: the first one's run is what keeps the
    // conversation busy. It reads what the first one started rather than a refusal.
    const again = await replay()
    return { launched: null, status: again ?? unavailable(body.id, 'assistant_busy') }
  }
  if (launched.kind !== 'launched') return { launched: null, status: unavailable(body.id, 'assistant_no_access') }
  return { launched, status: { channelId: launched.channelId, id: body.id, state: 'starting' } }
}
