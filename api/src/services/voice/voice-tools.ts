import { requireVoiceOccurrence } from './voice-occurrence.js'
import { createHash, randomUUID } from 'node:crypto'

import type { Prisma, PrismaClient, VoiceSession } from '@prisma/client'
import { parseVoiceToolCalls, type VoiceToolCallEntry } from '@nessie/db'
import type { UoaRosterDeps } from '@nessie/team-admin'
import {
  attributionFromActorContext,
  runWebSearch,
  WebSearchError,
  TOOL_CATALOG_NAME,
  ToolCatalog,
  type LedgerIdentityService,
  SYSTEM_TOOL_FEEDBACK_TOOL, saveSystemToolFeedback,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { listThreadMessages } from '../message-read-model.js'
import { isOpenAiVoiceModel, type OpenAiToolDeclaration } from './ledger-openai-live.js'
import { voiceSessionBillingContext, VoiceSessionError } from './voice-session.js'

/**
 * What the assistant can actually do while you are talking to it.
 *
 * Every tool executes **server-side** with the caller's own authority. The
 * model chooses; it never holds a credential and never reaches anything the
 * person could not reach by typing. That is the whole security story, and it
 * is why the declarations can be handed to Gemini without widening anything.
 *
 * The set is smaller than the assistant's full typed toolset on purpose. A
 * spoken answer has to arrive in a couple of seconds, and every byte returned
 * here is re-billed on every subsequent turn of the call (Gemini re-sends the
 * accumulated context each turn), so results are capped far below the ordinary
 * chokepoint. Anything slower or larger goes through `pa_send`, which hands
 * the work to a normal run and speaks the answer when it lands.
 */

/**
 * Voice-sized result cap.
 *
 * The ordinary tool chokepoint allows 32,000 characters. That would be
 * ruinous here: the model re-sends its whole context every turn, so a single
 * fat result is paid for again on every exchange that follows it.
 */
const VOICE_RESULT_MAX_CHARS = 2_400

const truncateForVoice = (text: string): string =>
  text.length <= VOICE_RESULT_MAX_CHARS
    ? text
    : `${text.slice(0, VOICE_RESULT_MAX_CHARS)}\n[…truncated for a spoken answer]`

const canonicalArguments = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonicalArguments)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0)
      .map(([key, nested]) => [key, canonicalArguments(nested)]))
  }
  return value
}

export const hashToolArguments = (args: Record<string, unknown>): string =>
  createHash('sha256').update(JSON.stringify(canonicalArguments(args))).digest('hex')

export type VoiceToolContext = {
  rosterDeps?: UoaRosterDeps
  providerCallId?: string
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
  prisma: PrismaClient
  session: VoiceSession
}

type VoiceTool = {
  declaration: Record<string, unknown>
  run: (args: Record<string, unknown>, context: VoiceToolContext) => Promise<Record<string, unknown>>
}

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

/**
 * Live web search, through the same Ledger-routed implementation the typed
 * agent uses — `runWebSearch` was moved into `@nessie/runtime` precisely so
 * both processes call one copy rather than forking it.
 */
const webSearchTool: VoiceTool = {
  declaration: {
    name: 'web_search',
    description:
      'Search the web for current information — news, facts, prices, anything you would otherwise be '
      + 'guessing at from memory. Returns a short list of results. Use it whenever the answer depends '
      + 'on something recent or something you are unsure of, and say what you found in your own words.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'What to search for, as a search query.' },
      },
      required: ['query'],
    },
  },
  run: async (args, context) => {
    const query = asString(args['query'])
    if (!query) return { ok: false, error: 'No search query was provided.' }
    try {
      const agent = await context.prisma.agent.findUnique({
        where: { id: context.session.agentId }, select: { agentKind: true },
      })
      if (!agent) return { ok: false, error: 'The call agent is unavailable.' }
      const output = await runWebSearch(query, {
        attribution: attributionFromActorContext(context.actorContext, {
          agentId: context.session.agentId,
          agentKind: agent.agentKind,
          systemComponent: 'voice-call',
        }),
        count: 4,
        ledgerIdentity: context.ledgerIdentity,
        toolCallId: `voice:${context.session.id}`,
      })
      const results = (output.results ?? []).slice(0, 4).map((result) => ({
        title: result.title,
        snippet: truncateForVoice(result.snippet ?? ''),
        url: result.url,
      }))
      return { ok: true, results }
    } catch (error) {
      if (error instanceof WebSearchError) return { ok: false, error: error.message }
      return { ok: false, error: 'The search could not be completed.' }
    }
  },
}

/**
 * Older conversation, on demand.
 *
 * The call seeds only a small recent slice, because Gemini re-bills the whole
 * accumulated context on every turn — a generous seed is not paid once, it is
 * paid again every time anyone speaks. This is the escape hatch: reach further
 * back only when the conversation actually needs it.
 */
const conversationHistoryTool: VoiceTool = {
  declaration: {
    name: 'conversation_history',
    description:
      'Read further back in this conversation than you were given at the start. Use it when the person '
      + 'refers to something you cannot see — an earlier decision, a name, a number. Optionally filter '
      + 'by a word or phrase to find the relevant part.',
    parameters: {
      type: 'OBJECT',
      properties: {
        contains: {
          type: 'STRING',
          description: 'Optional word or phrase to look for. Omit to read the most recent stretch.',
        },
      },
    },
  },
  run: async (args, context) => {
    const page = await listThreadMessages(context.prisma, context.session.threadId, {
      sourceActor: context.actorContext, teamId: context.actorContext.tenant.teamId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      limit: 120,
      organizationId: context.session.organizationId,
      // The caller is the viewer, so the disclosure predicate is the same one
      // the DM itself renders through — a message they cannot see stays unseen.
      viewerUserId: context.session.userId,
    })
    const needle = asString(args['contains'])?.toLowerCase() ?? null
    const matched = page.data
      .filter((message) => !message.deletedAt && message.content.trim().length > 0)
      .filter((message) => (needle ? message.content.toLowerCase().includes(needle) : true))
      .slice(0, 20)
      .reverse()
      .map((message) => ({
        who: message.role === 'user' ? 'person' : 'assistant',
        when: message.createdAt,
        text: truncateForVoice(message.content),
      }))
    return matched.length === 0
      ? { ok: true, found: 0, note: 'Nothing further back matches.' }
      : { ok: true, found: matched.length, messages: matched }
  },
}

/**
 * Hand work to the assistant's own longer-running self.
 *
 * Posts an ordinary user message through the normal path, so the run it starts
 * is indistinguishable from one the person typed and every existing gate
 * applies. It answers immediately — Gemini Live blocks the conversation until
 * a tool responds, and a real run takes far longer than a person will wait.
 */
const handOffTool: VoiceTool = {
  declaration: {
    name: 'pa_send',
    description:
      'Hand a request to your own longer-running work: anything you cannot answer in a sentence or two '
      + 'right now — research, multi-step tasks, changing something, or work needing tools you do not '
      + 'have here. It starts immediately and the answer comes back to you as its own turn, so tell the '
      + 'person you are on it and keep talking.',
    parameters: {
      type: 'OBJECT',
      properties: {
        text: {
          type: 'STRING',
          description:
            'The request, written as the person would have typed it, complete enough to act on without '
            + 'the call for context.',
        },
      },
      required: ['text'],
    },
  },
  // Dispatched by the client, which posts the message as the person through
  // the ordinary message route with their own session. Executing it here would
  // mean forking message-create's post-commit work (orchestration, push,
  // realtime) into the voice path.
  run: async () => ({ ok: false, error: 'pa_send is dispatched by the client.' }),
}

const TOOLS: Record<string, VoiceTool> = {
  system_tool_feedback: {
    declaration: { name: SYSTEM_TOOL_FEEDBACK_TOOL.id, description: SYSTEM_TOOL_FEEDBACK_TOOL.description,
      parameters: SYSTEM_TOOL_FEEDBACK_TOOL.parameters },
    run: async (args, context) => {
      if (!context.providerCallId) throw new Error('Feedback requires a voice tool call identity.')
      const pinned = await voiceSessionBillingContext(context.prisma, context.actorContext, context.session)
      const channel = await context.prisma.channel.findFirst({
        where: { id: context.session.channelId, organizationId: context.session.organizationId },
        select: { projectId: true, project: { select: { teamId: true } } },
      })
      if (!channel) throw new VoiceSessionError('VOICE_SESSION_TEAM_REVOKED', 'Call team is unavailable.', 403)
      const teamId = channel.project?.teamId ?? null
      const origin = AuthorizedActionContextSchema.parse({
        ...pinned,
        tenant: { organizationId: context.session.organizationId,
          projectId: channel.projectId ?? undefined, teamId: teamId ?? undefined },
        actionContext: { ...pinned.actionContext, teamId: teamId ?? undefined },
      })
      await saveSystemToolFeedback(context.prisma, args, {
        organizationId: context.session.organizationId,
        teamId,
        agentId: context.session.agentId, userId: context.session.userId, runId: null,
        voiceSessionId: context.session.id, callId: context.providerCallId, actorContext: origin,
      })
      return { ok: true, message: 'Procedure feedback saved; semantic indexing is queued.' }
    },
  },
  conversation_history: conversationHistoryTool,
  pa_send: handOffTool,
  web_search: webSearchTool,
}

const geminiSchema = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(geminiSchema)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => key !== 'additionalProperties')
    .map(([key, nested]) => [key,
      key === 'type' && typeof nested === 'string' ? nested.toUpperCase() : geminiSchema(nested)]))
}

const openAiSchema = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object') return {}
  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert)
    if (!node || typeof node !== 'object') return node
    return Object.fromEntries(Object.entries(node).map(([key, nested]) => [
      key,
      key === 'type' && typeof nested === 'string' ? nested.toLowerCase() : convert(nested),
    ]))
  }
  return convert(value) as Record<string, unknown>
}

export const OPEN_AI_PRELOADED_TOOL_IDS = [
  'conversation_history',
  'pa_send',
  'system_tool_feedback',
  'web_search',
] as const

export const createVoiceToolCatalog = (): ToolCatalog => new ToolCatalog(
  Object.entries(TOOLS).map(([name, tool]) => ({
    capabilityId: name === 'pa_send' ? 'longer-work'
      : name === 'web_search' ? 'live-research' : 'conversation',
    capabilityLabel: name === 'pa_send' ? 'Longer work'
      : name === 'web_search' ? 'Live research' : 'Conversation',
    capabilityBrief: name === 'pa_send'
      ? 'Hand multi-step requests to this agent in the current conversation, with its authorized tool catalog.'
      : name === 'web_search' ? 'Search current public information during this call.'
        : 'Read earlier turns of this conversation.',
    descriptor: { toolName: name, description: String(tool.declaration['description']),
      inputSchema: tool.declaration['parameters'] as Record<string, unknown> },
    summary: String(tool.declaration['description']),
  })),
)

const voiceCatalogStateForSession = async (
  prisma: PrismaClient | Prisma.TransactionClient, sessionId: string, preloadAll = false,
): Promise<{ catalog: ToolCatalog; sequence: number }> => {
  const catalog = createVoiceToolCatalog()
  const sessionRow = await prisma.voiceSession.findUnique({
    where: { id: sessionId },
    select: { toolCalls: true },
  })
  const calls = parseVoiceToolCalls(sessionRow?.toolCalls)
    .filter((entry) => entry.toolName === TOOL_CATALOG_NAME)
  calls.sort((a, b) => {
    const aRes = a.result && typeof a.result === 'object' && !Array.isArray(a.result)
      ? a.result as Record<string, unknown> : null
    const bRes = b.result && typeof b.result === 'object' && !Array.isArray(b.result)
      ? b.result as Record<string, unknown> : null
    const aSeq = typeof aRes?.['catalogSequence'] === 'number' ? aRes['catalogSequence'] : 0
    const bSeq = typeof bRes?.['catalogSequence'] === 'number' ? bRes['catalogSequence'] : 0
    if (bSeq !== aSeq) return bSeq - aSeq
    if (b.createdAt !== a.createdAt) return b.createdAt.localeCompare(a.createdAt)
    return b.id.localeCompare(a.id)
  })
  const last = calls[0]
  const result = last?.result && typeof last.result === 'object' && !Array.isArray(last.result)
    ? last.result as Record<string, unknown> : null
  const ids = Array.isArray(result?.['activeIds'])
    ? result['activeIds'].filter((id): id is string => typeof id === 'string') : []
  if (typeof result?.['catalogRevision'] === 'string'
    && result['catalogRevision'].split(':')[0] === catalog.snapshot().revision.split(':')[0]) {
    catalog.restore(ids)
  }
  catalog.execute({
    action: 'load',
    operationIds: preloadAll ? [...OPEN_AI_PRELOADED_TOOL_IDS] : ['system_tool_feedback'],
  })
  return { catalog, sequence: typeof result?.['catalogSequence'] === 'number'
    ? result['catalogSequence'] : 0 }
}

const voiceCatalogForSession = async (
  prisma: PrismaClient | Prisma.TransactionClient, sessionId: string, preloadAll = false,
): Promise<ToolCatalog> => (await voiceCatalogStateForSession(prisma, sessionId, preloadAll)).catalog

/** Declarations for Gemini's `setup`, in a fixed order. */
export const voiceToolDeclarations = (activeIds: readonly string[] = []): Array<Record<string, unknown>> => {
  const catalog = createVoiceToolCatalog()
  catalog.restore(activeIds)
  catalog.execute({ action: 'load', operationIds: ['system_tool_feedback'] })
  return catalog.snapshot().descriptors.map((descriptor) => ({
    name: descriptor.toolName, description: descriptor.description,
    parameters: geminiSchema(descriptor.inputSchema),
  }))
}

/** Declarations for OpenAI Realtime, using lowercase JSON Schema and preloaded tools. */
export const openAiVoiceToolDeclarations = (
  activeIds: readonly string[] = OPEN_AI_PRELOADED_TOOL_IDS,
): OpenAiToolDeclaration[] => {
  const catalog = createVoiceToolCatalog()
  catalog.restore(activeIds)
  catalog.execute({ action: 'load', operationIds: [...OPEN_AI_PRELOADED_TOOL_IDS] })
  return catalog.snapshot().descriptors.map((descriptor) => ({
    type: 'function' as const,
    name: descriptor.toolName,
    description: descriptor.description,
    parameters: openAiSchema(descriptor.inputSchema),
  }))
}

export const voiceSessionCatalog = async (
  prisma: PrismaClient | Prisma.TransactionClient, sessionId: string, model?: string,
): Promise<{
  functionDeclarations: Array<Record<string, unknown>>
  revision: string
  sequence: number
}> => {
  const openAi = isOpenAiVoiceModel(model)
  const { catalog, sequence } = await voiceCatalogStateForSession(prisma, sessionId, openAi)
  return {
    functionDeclarations: openAi
      ? openAiVoiceToolDeclarations(catalog.snapshot().activeIds)
      : voiceToolDeclarations(catalog.snapshot().activeIds),
    revision: catalog.snapshot().revision,
    sequence,
  }
}

/** The names the model has, for the system instruction — so it stops guessing. */
export const voiceToolNames = (): string[] => ['system_tool_feedback', TOOL_CATALOG_NAME]

/** All voice tools are loaded from the start on OpenAI Realtime calls. */
export const openAiVoiceToolNames = (): string[] => [
  'conversation_history', 'pa_send', 'system_tool_feedback', TOOL_CATALOG_NAME, 'web_search',
]

export const isVoiceTool = (name: string): boolean => name === TOOL_CATALOG_NAME || Object.hasOwn(TOOLS, name)

/**
 * Runs one tool.
 *
 * `pa_send` is deliberately absent: the route owns it, because posting a
 * message carries post-commit work (orchestration, push, realtime) that lives
 * with the message-create path and must not be duplicated here.
 */
export const runVoiceTool = async (
  name: string,
  args: Record<string, unknown>,
  context: VoiceToolContext,
): Promise<Record<string, unknown>> => {
  const tool = TOOLS[name]
  if (!Object.hasOwn(TOOLS, name) || !tool) {
    throw new VoiceSessionError('VOICE_TOOL_UNKNOWN', `Unknown tool: ${name}`, 400)
  }
  return tool.run(args, context)
}

export type RunVoiceToolCallInput = {
  session: VoiceSession
  name: string
  args: Record<string, unknown>
  providerCallId: string
  context: VoiceToolContext
}

export type RunVoiceToolCallResult = {
  catalog?: { functionDeclarations: Array<Record<string, unknown>>; revision: string; sequence: number }
  result: Record<string, unknown>
  replayed: boolean
}

/**
 * The whole `POST /tool-call` workflow: idempotency lookup, the per-call
 * spend ceiling, execution, and the transactional write — one place, so the
 * billing-relevant invariant (a replay never re-runs, a call over the ceiling
 * never runs at all) cannot drift between call sites.
 *
 * Gemini's own call id is the idempotency key: it retries a call it did not
 * see answered, and the work must not run twice. Different arguments under an
 * already-used id is a different action wearing a used name, and is refused
 * rather than replayed.
 */
export const runVoiceToolCall = async (
  prisma: PrismaClient,
  input: RunVoiceToolCallInput,
): Promise<RunVoiceToolCallResult> => {
  await requireVoiceOccurrence(prisma, input.context.actorContext, input.session)
  input = { ...input, context: { ...input.context,
    actorContext: await voiceSessionBillingContext(prisma, input.context.actorContext,
      input.session, true, input.context.rosterDeps) } }
  if (!isVoiceTool(input.name)) {
    throw new VoiceSessionError('VOICE_TOOL_UNKNOWN', `Unknown tool: ${input.name}`, 400)
  }

  const argumentsHash = hashToolArguments(input.args)
  if (input.name === TOOL_CATALOG_NAME) {
    // The session row serializes catalog transitions across API instances. The
    // read, mutation receipt and call count commit together; JSONB row order
    // is never used as an event sequence.
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${input.session.id}::uuid FOR UPDATE`
      const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: input.session.id },
        select: { model: true, toolCallCount: true, maxToolCalls: true, status: true, toolCalls: true } })
      const calls = parseVoiceToolCalls(session.toolCalls)
      const prior = calls.find((entry) => entry.providerCallId === input.providerCallId)
      if (prior) {
        if (prior.toolName !== input.name || prior.argumentsHash !== argumentsHash) throw new VoiceSessionError(
          'VOICE_TOOL_CALL_MISMATCH', 'That call id was already used with different arguments.', 409)
        return { result: (prior.result ?? {}) as Record<string, unknown>, replayed: true,
          catalog: await voiceSessionCatalog(tx, input.session.id, input.session.model) }
      }
      if (session.status !== 'active') throw new VoiceSessionError(
        'VOICE_SESSION_ENDED', 'This call has ended.', 409)
      const openAi = isOpenAiVoiceModel(session.model)
      const catalog = await voiceCatalogForSession(tx, input.session.id, openAi)
      const answer = catalog.execute(input.args)
      const state = catalog.snapshot()
      const result = { ok: answer.success, output: answer.output,
        activeIds: state.activeIds, catalogRevision: state.revision,
        catalogSequence: session.toolCallCount + 1 }
      const nextCalls: VoiceToolCallEntry[] = [
        ...calls,
        {
          id: randomUUID(),
          providerCallId: input.providerCallId,
          toolName: input.name,
          argumentsHash,
          result: result as Prisma.JsonValue,
          createdAt: new Date().toISOString(),
        },
      ]
      await tx.voiceSession.update({
        where: { id: input.session.id },
        data: {
          toolCallCount: { increment: 1 },
          toolCalls: nextCalls as unknown as Prisma.InputJsonValue,
        },
      })
      return { result, replayed: false, catalog: {
        functionDeclarations: openAi
          ? openAiVoiceToolDeclarations(state.activeIds)
          : voiceToolDeclarations(state.activeIds),
        revision: state.revision,
        sequence: session.toolCallCount + 1 } }
    })
  }
  // Claim the provider call before invoking anything with effects. A retry
  // finding a null result cannot know whether the first invocation acted; it
  // must wait for that invocation or report uncertainty, never run it again.
  const claim = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${input.session.id}::uuid FOR UPDATE`
    const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: input.session.id },
      select: { model: true, status: true, toolCalls: true } })
    const calls = parseVoiceToolCalls(session.toolCalls)
    const prior = calls.find((entry) => entry.providerCallId === input.providerCallId)
    if (prior) {
      if (prior.toolName !== input.name || prior.argumentsHash !== argumentsHash) throw new VoiceSessionError(
        'VOICE_TOOL_CALL_MISMATCH', 'That call id was already used with different arguments.', 409)
      if (prior.result === null) throw new VoiceSessionError(
        'VOICE_TOOL_CALL_PENDING', 'This tool call is still being resolved.', 409)
      return { replayed: true as const, result: prior.result as Record<string, unknown> }
    }
    if (session.status !== 'active') throw new VoiceSessionError(
      'VOICE_SESSION_ENDED', 'This call has ended.', 409)
    const catalog = await voiceCatalogForSession(tx, input.session.id, isOpenAiVoiceModel(session.model))
    if (!catalog.isActive(input.name)) throw new VoiceSessionError(
      'VOICE_TOOL_NOT_LOADED', 'Open and load this operation first.', 409)
    const nextCalls: VoiceToolCallEntry[] = [
      ...calls,
      {
        id: randomUUID(),
        providerCallId: input.providerCallId,
        toolName: input.name,
        argumentsHash,
        result: null,
        createdAt: new Date().toISOString(),
      },
    ]
    await tx.voiceSession.update({
      where: { id: input.session.id },
      data: {
        toolCallCount: { increment: 1 },
        toolCalls: nextCalls as unknown as Prisma.InputJsonValue,
      },
    })
    return { replayed: false as const }
  })
  if (claim.replayed) {
    // A message can be deleted or its disclosure grant revoked between deliveries.
    const result = input.name === 'conversation_history'
      ? await conversationHistoryTool.run(input.args, input.context)
      : claim.result
    return { result, replayed: true }
  }

  // A known tool error is also a completed result, so a retry sees the same
  // outcome. A process loss or unknown failure leaves the claim unresolved.
  const result = await runVoiceTool(input.name, input.args,
    { ...input.context, providerCallId: input.providerCallId })
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${input.session.id}::uuid FOR UPDATE`
    const row = await tx.voiceSession.findUnique({ where: { id: input.session.id }, select: { toolCalls: true } })
    const nextCalls = parseVoiceToolCalls(row?.toolCalls).map((entry) =>
      entry.providerCallId === input.providerCallId
        ? { ...entry, result: result as Prisma.JsonValue }
        : entry,
    )
    await tx.voiceSession.update({
      where: { id: input.session.id },
      data: { toolCalls: nextCalls as unknown as Prisma.InputJsonValue },
    })
  })
  return { result, replayed: false }
}
