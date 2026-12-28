import { T3LocalThreadIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { z } from 'zod'
import {
  activeRun, interruptT3Session, readT3Session, readT3SessionHistory, readT3SessionItem, repeatKey,
  respondToT3Session, sendT3SessionMessage, type T3SessionFailure, type T3SessionTarget,
} from '../../services/dev-t3-session-actions.js'
import {
  listT3Sessions, reachT3Session, T3_SESSION_STATES, type T3CatalogueQuery,
} from '../../services/dev-t3-session-catalogue.js'
import {
  digestT3Messages, FULL_MESSAGE_CHARACTERS, pendingT3Requests,
} from '../../services/dev-t3-session-digest.js'
import { listT3Computers, startT3Session, type T3SessionStart } from '../../services/dev-t3-session-start.js'
import { projectFlatMessages, type T3SessionDeps } from '../../services/dev-t3-local-session.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * T3 Code sessions for a connected app: one list over every computer the person owns, then read, message, answer,
 * stop and start. They use the live list and connection behind the Dev page, so they reach what that page reaches.
 */

const refusal = ({ code, error }: Pick<T3SessionFailure, 'code' | 'error'>) => ({ code, error })
const unavailable = refusal({ code: 'T3_SESSIONS_UNAVAILABLE', error: 'T3 sessions are not available here.' })

type Call = { deps: T3SessionDeps; actor: AuthorizedActionContext }

/** Changes check the person's access again at that moment, as the organize tools do. */
async function admit(context: McpToolContext, fresh: boolean): Promise<Call | null> {
  const { prisma, encryptionKeyRing, taskVisibilityFor, personDisplays, humanAuthority, actorContext } = context
  if (!taskVisibilityFor || !personDisplays) return null
  const deps = { prisma, encryptionKeyRing, taskVisibilityFor, personDisplays }
  const prepared = humanAuthority
    ? await prepareActorHumanAuthority(humanAuthority, actorContext, { fresh }) : undefined
  if (prepared ? !prepared.actorContext : actorContext.actionContext.uoaIdentity) return null
  return { deps, actor: prepared?.actorContext ?? actorContext }
}

const target = {
  executorId: z.string().uuid().describe('The computer, from nessie_t3_session_list.'),
  threadId: T3LocalThreadIdSchema.describe('The session, from the same row.'),
}
const targetOf = (input: Record<string, unknown>) => input as T3SessionTarget

const linkTo = async (context: McpToolContext, { executorId, threadId }: T3SessionTarget) => {
  const url = await context.teamUrl?.(`/dev/t3/${executorId}/${encodeURIComponent(threadId)}`, null)
  return url ? { url } : {}
}

const read = (tool: Omit<McpToolDefinition, 'effect' | 'requiredScope' | 'run'>,
  run: (call: Call, input: Record<string, unknown>, context: McpToolContext) => Promise<unknown>): McpToolDefinition => ({
  ...tool, effect: 'read', requiredScope: 'coding_sessions_read',
  run: async (context, input) => {
    requireScope(context.scopes, 'coding_sessions_read')
    const call = await admit(context, false)
    return call ? run(call, input, context) : unavailable
  },
})
const change = (tool: Omit<McpToolDefinition, 'effect' | 'requiredScope' | 'run'>,
  run: (call: Call, input: Record<string, unknown>, context: McpToolContext) => Promise<unknown>): McpToolDefinition => ({
  ...tool, effect: 'write', requiredScope: 'coding_sessions_execute',
  run: async (context, input) => {
    requireScope(context.scopes, 'coding_sessions_execute')
    const call = await admit(context, true)
    return call ? run(call, input, context) : unavailable
  },
})

async function readConversation({ deps, actor }: Call, at: T3SessionTarget, context: McpToolContext) {
  const session = await readT3Session(deps, actor, at)
  if (!session.ok) return refusal(session)
  const { data } = session
  if (!data.bridgeReady && !data.messages.length) {
    return refusal({ code: (data.bridgeErrorCode ?? 'BRIDGE_UNAVAILABLE').toUpperCase(),
      error: data.bridgeError ?? 'This computer did not answer.' })
  }
  const selection = data.thread?.modelSelection
  return {
    source: 't3', executorId: data.executorId, computer: data.machineLabel, environmentId: data.environmentId,
    threadId: data.threadId, title: data.session?.title ?? data.thread?.title ?? '',
    project: data.session?.projectTitle ?? null, status: data.session?.status ?? null,
    running: data.session?.running ?? false,
    provider: selection?.instanceId ?? data.session?.provider ?? null,
    model: selection?.model ?? data.session?.model ?? null,
    branch: data.thread?.branch ?? data.session?.branch ?? null,
    canSend: data.canSend,
    ...(data.canSend ? {} : { cannotSendBecause: data.session?.ticketHold
      ? `The session works on ticket ${data.session.ticketHold.key}. Continue it through the ticket.`
      : 'A ticket controls the session, or its computer takes no work now.' }),
    waitingFor: pendingT3Requests(data.runtimeRequests, data.items),
    messages: digestT3Messages(data.messages),
    olderCursor: data.hasMoreHistory ? data.historyCursor : null,
    ...await linkTo(context, at),
  }
}

async function readMessage({ deps, actor }: Call, at: T3SessionTarget, messageId: string) {
  const result = await readT3SessionItem(deps, actor, at, messageId)
  if (!result.ok) return refusal(result)
  const [message] = projectFlatMessages([{ item: result.data.item }])
  if (!message) return refusal({ code: 'MESSAGE_NOT_FOUND', error: 'That message is not in this session.' })
  const [digest] = digestT3Messages([{ ...message, text: '' }])
  return { ...digest!, text: message.text.slice(0, FULL_MESSAGE_CHARACTERS),
    ...(message.text.length > FULL_MESSAGE_CHARACTERS ? { cutFrom: message.text.length } : {}) }
}

export const t3SessionTools = (): McpToolDefinition[] => [
  read({
    name: 'nessie_t3_session_list',
    title: 'List T3 sessions on every computer',
    description: 'List the person’s T3 Code sessions across all their computers in one call, latest first, with the '
      + 'computer, project, model, state, ticket and the executorId and threadId the other session tools take. Needs '
      + 'no input. Also names each computer, its session counts and why one did not answer. It asks the computers '
      + 'live, so it can take a few seconds.',
    inputSchema: {
      computer: z.string().min(1).max(200).optional().describe('A computer’s name or executorId.'),
      project: z.string().min(1).max(200).optional().describe('Part of a project’s name.'),
      state: z.enum(['open', ...T3_SESSION_STATES, 'all']).optional()
        .describe('open (default) is needs_you, working and idle together.'),
      query: z.string().min(1).max(200).optional()
        .describe('Words in the title, project, branch, group, model or ticket.'),
      limit: z.number().int().min(1).max(100).optional().describe('Default 25.'),
      cursor: z.string().min(1).max(2048).optional().describe('nextCursor of the previous page, with the same filters.'),
    },
  }, async ({ deps, actor }, input, context) => {
    const result = await listT3Sessions(deps, actor, input as T3CatalogueQuery)
    if (!result.ok) return refusal(result)
    const base = await context.teamUrl?.('/dev/t3', null)
    return { ...result.data, sessions: result.data.sessions.map(session => base
      ? { ...session, url: `${base}/${session.executorId}/${encodeURIComponent(session.threadId)}` } : session) }
  }),
  read({
    name: 'nessie_t3_session_get',
    title: 'Read a T3 session',
    description: 'Read one T3 session: its state, latest messages, and any question or approval it waits for. '
      + 'Pass olderCursor as cursor for earlier messages, or messageId for the full text of a message that was cut.',
    inputSchema: {
      ...target,
      cursor: z.string().min(1).max(4096).optional().describe('olderCursor of the previous page.'),
      messageId: z.string().min(1).max(1024).optional().describe('One message whose cutFrom shows it was cut.'),
    },
  }, async (call, input, context) => {
    const at = targetOf(input)
    const reached = await reachT3Session(call.deps, call.actor, at)
    if (!reached.ok) return refusal(reached)
    if (input.messageId) return readMessage(call, at, input.messageId as string)
    if (!input.cursor) return readConversation(call, at, context)
    const page = await readT3SessionHistory(call.deps, call.actor, at,
      { cursor: input.cursor as string, view: 'conversation' })
    return page.ok ? { threadId: at.threadId, messages: digestT3Messages(page.data.messages),
      olderCursor: page.data.hasMoreHistory ? page.data.nextCursor : null } : refusal(page)
  }),
  read({
    name: 'nessie_t3_computer_list',
    title: 'List computers that run T3 sessions',
    description: 'List the computers this person can see in the team, with their T3 environment, load and whether a '
      + 'session can start there now. No agent is needed. Pass computer to read its T3 projects, providers and models, '
      + 'which nessie_t3_session_start takes.',
    inputSchema: {
      computer: z.string().min(1).max(200).optional().describe('A computer’s name or executorId.'),
    },
  }, async ({ deps, actor }, input) => {
    const result = await listT3Computers(deps, actor, input.computer as string | undefined)
    return result.ok ? result.data : refusal(result)
  }),
  change({
    name: 'nessie_t3_session_start',
    title: 'Start a T3 session',
    description: 'Start a T3 Code session on one of the person’s computers with a first message. The agent there can '
      + 'change files and run commands, within the access the person gave their T3 Code connection. Name the computer '
      + 'and the T3 project; the project’s own model is used unless one is given.',
    inputSchema: {
      computer: z.string().min(1).max(200).describe('A computer’s name or executorId.'),
      project: z.string().min(1).max(200).describe('A T3 Code project’s name or projectId on that computer.'),
      message: z.string().min(1).max(32_000).describe('The task, with everything the agent needs to know.'),
      title: z.string().min(1).max(200).optional().describe('Defaults to the first line of the message.'),
      model: z.string().min(1).max(120).optional(),
      provider: z.string().min(1).max(120).optional().describe('Only when several providers offer the model.'),
      baseBranch: z.string().min(1).max(200).regex(/^[\w-][\w./-]*$/u).optional()
        .describe('Work in a new worktree from this branch on origin, such as main. Otherwise in the project folder.'),
      requestId: z.string().min(1).max(120).optional()
        .describe('Your own id for this start. The same id and message return the same session.'),
    },
  }, async ({ deps, actor }, input, context) => {
    const result = await startT3Session(deps, actor, input as T3SessionStart)
    return result.ok ? { started: true, ...result.data, ...await linkTo(context, result.data) } : refusal(result)
  }),
  change({
    name: 'nessie_t3_session_send',
    title: 'Send a message to a T3 session',
    description: 'Send an instruction to an existing T3 session. A working session takes it into its current turn; an '
      + 'idle one starts a new turn. mode queue waits for the current turn to finish instead.',
    inputSchema: {
      ...target,
      message: z.string().min(1).max(32_000),
      mode: z.enum(['auto', 'queue']).optional(),
      provider: z.string().min(1).max(60).optional().describe('Switch provider and model from this turn on. Pass both.'),
      model: z.string().min(1).max(120).optional(),
      requestId: z.string().min(1).max(100).optional()
        .describe('Your own id for this message. The same id and message are not sent twice.'),
    },
  }, async ({ deps, actor }, input) => {
    const at = targetOf(input)
    if (Boolean(input.provider) !== Boolean(input.model)) {
      return refusal({ code: 'MODEL_REQUIRED', error: 'Pass provider and model together.' })
    }
    const reached = await reachT3Session(deps, actor, at)
    if (!reached.ok) return refusal(reached)
    const message = input.message as string
    const result = await sendT3SessionMessage(deps, actor, at, {
      message, mode: input.mode as 'auto' | 'queue' | undefined,
      provider: input.provider as string | undefined, model: input.model as string | undefined,
      ...(input.requestId ? { clientActionId: repeatKey(at.threadId, input.requestId as string, message) } : {}),
    })
    return result.ok ? { delivered: true, executorId: at.executorId, threadId: at.threadId } : refusal(result)
  }),
  change({
    name: 'nessie_t3_session_answer',
    title: 'Answer a T3 session’s question',
    description: 'Answer, decline or dismiss what a T3 session waits for, as nessie_t3_session_get shows in '
      + 'waitingFor. Questions can be answered. An approval can only be declined here: the person approves it in the '
      + 'session itself.',
    inputSchema: {
      ...target,
      requestId: z.string().min(1).max(1024).describe('From waitingFor.'),
      action: z.enum(['answer', 'decline', 'dismiss'])
        .describe('answer or dismiss a question, decline an approval.'),
      answers: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional()
        .describe('For answer: each question’s id with an option value, a list of them, or free text.'),
      feedback: z.string().min(1).max(4_000).optional().describe('For decline: what to do instead.'),
    },
  }, async ({ deps, actor }, input, context) => {
    const at = targetOf(input)
    const requestId = input.requestId as string
    const reached = await reachT3Session(deps, actor, at)
    if (!reached.ok) return refusal(reached)
    const session = await readT3Session(deps, actor, at)
    if (!session.ok) return refusal(session)
    const pending = pendingT3Requests(session.data.runtimeRequests, session.data.items)
      .find(request => request.requestId === requestId)
    if (!pending) {
      return refusal({ code: 'REQUEST_NOT_PENDING', error: 'The session no longer waits for that. Read it again.' })
    }
    const fits = input.action === 'decline' ? pending.kind === 'approval' : pending.kind === 'question'
    if (!fits) {
      return { ...refusal({ code: 'PERSON_REQUIRED', error: pending.kind === 'question'
        ? 'This is a question: answer or dismiss it.'
        : 'Only the person can approve this or supply a secret. Ask them to open the session.' }),
      ...await linkTo(context, at) }
    }
    if (input.action === 'answer' && !input.answers) {
      return refusal({ code: 'ANSWERS_REQUIRED', error: 'Pass answers keyed by each question’s id.' })
    }
    const result = await respondToT3Session(deps, actor, at, input.action === 'dismiss'
      ? { kind: 'dismiss', requestId }
      : { kind: 'respond', requestId, ...(input.action === 'decline'
        ? { decision: 'decline' as const, ...(input.feedback ? { feedback: input.feedback as string } : {}) }
        : { answers: input.answers as Record<string, string | string[]> }) })
    return result.ok ? { answered: true, executorId: at.executorId, threadId: at.threadId } : refusal(result)
  }),
  change({
    name: 'nessie_t3_session_stop',
    title: 'Stop a T3 session’s work',
    description: 'Stop what a T3 session is doing now. The session and its history stay, and a new message continues '
      + 'it. force also ends work that does not react to a normal stop.',
    inputSchema: { ...target, force: z.boolean().optional() },
  }, async ({ deps, actor }, input) => {
    const at = targetOf(input)
    const reached = await reachT3Session(deps, actor, at)
    if (!reached.ok) return refusal(reached)
    if (!input.force) {
      const run = await activeRun(deps, actor, at)
      if (!run.ok) return refusal(run)
      if (!run.data) return { stopped: false, reason: 'Nothing was running.' }
      const result = await interruptT3Session(deps, actor, at, { runId: run.data })
      return result.ok ? { stopped: true } : refusal(result)
    }
    const result = await interruptT3Session(deps, actor, at, { force: true })
    return result.ok ? { stopped: true } : refusal(result)
  }),
]
