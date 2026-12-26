import { requireVoiceOccurrence } from './voice-occurrence.js'
import { createHash } from 'node:crypto'

import type { Prisma, PrismaClient, VoiceSession } from '@prisma/client'
import { canUseTeamSection } from '@nessie/db'
import type { UoaRosterDeps } from '@nessie/team-admin'
import {
  attributionFromActorContext,
  runWebSearch,
  WebSearchError,
  TOOL_CATALOG_NAME,
  type ToolCatalog,
  type LedgerIdentityService,
  saveSystemToolFeedback,
} from '@nessie/runtime'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'

import { listThreadMessages } from '../message-read-model.js'
import { isOpenAiVoiceModel } from './ledger-openai-live.js'
import {
  createVoiceToolCatalog, preloadVoiceTools, voiceToolDeclarations, type VoiceToolName,
} from './voice-tool-catalog.js'
import { voiceSessionBillingContext } from './voice-session-access.js'
import { VoiceSessionError } from './voice-session-caps.js'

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

type VoiceToolContext = {
  rosterDeps?: UoaRosterDeps
  providerCallId?: string
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
  prisma: PrismaClient
  session: VoiceSession
}

type VoiceTool = (args: Record<string, unknown>, context: VoiceToolContext) => Promise<Record<string, unknown>>

const asString = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : null

/**
 * Live web search, through the same Ledger-routed implementation the typed
 * agent uses — `runWebSearch` was moved into `@nessie/runtime` precisely so
 * both processes call one copy rather than forking it.
 */
const webSearchTool: VoiceTool = async (args, context) => {
  const query = asString(args['query'])
  if (!query) return { ok: false, error: 'No search query was provided.' }
  if (!await canUseTeamSection(context.prisma, context.actorContext, 'search')) {
    return { ok: false, error: 'Web search is not enabled for your account in this team.' }
  }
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
}

/**
 * Older conversation, on demand.
 *
 * The call seeds only a small recent slice, because Gemini re-bills the whole
 * accumulated context on every turn — a generous seed is not paid once, it is
 * paid again every time anyone speaks. This is the escape hatch: reach further
 * back only when the conversation actually needs it.
 */
const conversationHistoryTool: VoiceTool = async (args, context) => {
  const needle = asString(args['contains'])?.toLowerCase() ?? null
  const matched: Array<{ who: string; when: string; text: string }> = []
  // Each page is already in conversation order. Walk older raw rows when
  // disclosure filters leave gaps, with a bounded read budget per call.
  let before: string | undefined
  for (let pageIndex = 0; pageIndex < 8 && matched.length < 20; pageIndex++) {
    const page = await listThreadMessages(context.prisma, context.session.threadId, {
      sourceActor: context.actorContext, teamId: context.actorContext.tenant.teamId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      limit: 120, includeReplies: true, before,
      organizationId: context.session.organizationId, viewerUserId: context.session.userId,
    })
    matched.unshift(...page.data
      .filter(message => !message.deletedAt && message.content.trim().length > 0)
      .filter(message => !needle || message.content.toLowerCase().includes(needle))
      .slice(matched.length - 20)
      .map(message => ({
        who: message.role === 'user' ? 'person' : 'assistant',
        when: message.createdAt,
        text: truncateForVoice(message.content),
      })))
    if (!page.meta.nextCursor) break
    before = page.meta.nextCursor
  }
  return matched.length === 0
    ? { ok: true, found: 0, note: 'Nothing further back matches.' }
    : { ok: true, found: matched.length, messages: matched }
}

// The client posts the message through the conversation route.
const handOffTool: VoiceTool = async () => ({ ok: false, error: 'pa_send is dispatched by the client.' })

const TOOLS: Record<VoiceToolName, VoiceTool> = {
  system_tool_feedback: async (args, context) => {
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
  conversation_history: conversationHistoryTool,
  pa_send: handOffTool,
  web_search: webSearchTool,
}

const isVoiceTool = (name: string): name is VoiceToolName => Object.hasOwn(TOOLS, name)

const voiceCatalogStateForSession = async (
  prisma: PrismaClient | Prisma.TransactionClient, sessionId: string, openAi = false,
): Promise<{ catalog: ToolCatalog; sequence: number }> => {
  const catalog = createVoiceToolCatalog()
  const [last] = await prisma.$queryRaw<Array<{ result: Prisma.JsonValue }>>`
    SELECT result FROM voice_tool_calls
    WHERE voice_session_id = ${sessionId}::uuid AND tool_name = ${TOOL_CATALOG_NAME}
    ORDER BY COALESCE((result->>'catalogSequence')::integer, 0) DESC,
      created_at DESC, id DESC LIMIT 1
  `
  const result = last?.result && typeof last.result === 'object' && !Array.isArray(last.result)
    ? last.result as Record<string, unknown> : null
  const ids = Array.isArray(result?.['activeIds'])
    ? result['activeIds'].filter((id): id is string => typeof id === 'string') : []
  if (typeof result?.['catalogRevision'] === 'string'
    && result['catalogRevision'].split(':')[0] === catalog.snapshot().revision.split(':')[0]) {
    catalog.restore(ids)
  }
  preloadVoiceTools(catalog, openAi)
  return { catalog, sequence: typeof result?.['catalogSequence'] === 'number'
    ? result['catalogSequence'] : 0 }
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
  const state = catalog.snapshot()
  return { functionDeclarations: voiceToolDeclarations(state.descriptors, openAi), revision: state.revision, sequence }
}

export const runVoiceTool = async (
  name: string,
  args: Record<string, unknown>,
  context: VoiceToolContext,
): Promise<Record<string, unknown>> => {
  if (!isVoiceTool(name)) {
    throw new VoiceSessionError('VOICE_TOOL_UNKNOWN', `Unknown tool: ${name}`, 400)
  }
  return TOOLS[name](args, context)
}

type RunVoiceToolCallInput = {
  session: VoiceSession
  name: string
  args: Record<string, unknown>
  providerCallId: string
  context: VoiceToolContext
}

type RunVoiceToolCallResult = {
  catalog?: { functionDeclarations: Array<Record<string, unknown>>; revision: string; sequence: number }
  result: Record<string, unknown>
  replayed: boolean
}

/**
 * Claim each call once. The count records usage and orders catalog changes.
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
  if (input.name !== TOOL_CATALOG_NAME && !isVoiceTool(input.name)) {
    throw new VoiceSessionError('VOICE_TOOL_UNKNOWN', `Unknown tool: ${input.name}`, 400)
  }

  const argumentsHash = hashToolArguments(input.args)
  const callKey = { voiceSessionId: input.session.id, providerCallId: input.providerCallId }
  const where = { voiceSessionId_providerCallId: callKey }
  const lockAndReadReceipt = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${input.session.id}::uuid FOR UPDATE`
    const prior = await tx.voiceToolCall.findUnique({ where })
    if (prior && (prior.toolName !== input.name || prior.argumentsHash !== argumentsHash)) {
      throw new VoiceSessionError(
        'VOICE_TOOL_CALL_MISMATCH', 'That call id was already used with different arguments.', 409)
    }
    return prior
  }

  if (input.name === TOOL_CATALOG_NAME) {
    // The session row serializes catalog transitions across API instances. The
    // read, mutation receipt and call count commit together; JSONB row order
    // is never used as an event sequence.
    return prisma.$transaction(async (tx) => {
      const prior = await lockAndReadReceipt(tx)
      if (prior) {
        return { result: (prior.result ?? {}) as Record<string, unknown>, replayed: true,
          catalog: await voiceSessionCatalog(tx, input.session.id, input.session.model) }
      }
      const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: input.session.id },
        select: { model: true, toolCallCount: true, status: true } })
      if (session.status !== 'active') throw new VoiceSessionError(
        'VOICE_SESSION_ENDED', 'This call has ended.', 409)
      const openAi = isOpenAiVoiceModel(session.model)
      const { catalog } = await voiceCatalogStateForSession(tx, input.session.id, openAi)
      const answer = catalog.execute(input.args)
      const state = catalog.snapshot()
      const result = { ok: answer.success, output: answer.output,
        activeIds: state.activeIds, catalogRevision: state.revision,
        catalogSequence: session.toolCallCount + 1 }
      await tx.voiceToolCall.create({ data: { ...callKey, toolName: input.name,
        argumentsHash, result: result as Prisma.InputJsonValue } })
      await tx.voiceSession.update({ where: { id: input.session.id },
        data: { toolCallCount: { increment: 1 } } })
      // Keep required provider tools in the response even after a release.
      preloadVoiceTools(catalog, openAi)
      return { result, replayed: false, catalog: {
        functionDeclarations: voiceToolDeclarations(catalog.snapshot().descriptors, openAi),
        revision: state.revision,
        sequence: session.toolCallCount + 1 } }
    })
  }
  // Claim the provider call before invoking anything with effects. A retry
  // finding a null result cannot know whether the first invocation acted; it
  // must wait for that invocation or report uncertainty, never run it again.
  const claim = await prisma.$transaction(async (tx) => {
    const prior = await lockAndReadReceipt(tx)
    if (prior) {
      if (prior.result === null) throw new VoiceSessionError(
        'VOICE_TOOL_CALL_PENDING', 'This tool call is still being resolved.', 409)
      return { replayed: true as const, result: prior.result as Record<string, unknown> }
    }
    const session = await tx.voiceSession.findUniqueOrThrow({ where: { id: input.session.id },
      select: { model: true, status: true } })
    if (session.status !== 'active') throw new VoiceSessionError(
      'VOICE_SESSION_ENDED', 'This call has ended.', 409)
    const { catalog } = await voiceCatalogStateForSession(tx, input.session.id, isOpenAiVoiceModel(session.model))
    if (!catalog.isActive(input.name)) throw new VoiceSessionError(
      'VOICE_TOOL_NOT_LOADED', 'Open and load this operation first.', 409)
    await tx.voiceToolCall.create({ data: {
      ...callKey,
      toolName: input.name,
      argumentsHash,
    } })
    await tx.voiceSession.update({ where: { id: input.session.id },
      data: { toolCallCount: { increment: 1 } } })
    return { replayed: false as const }
  })
  if (claim.replayed) {
    // A message can be deleted or its disclosure grant revoked between deliveries.
    const result = input.name === 'conversation_history'
      ? await conversationHistoryTool(input.args, input.context)
      : claim.result
    return { result, replayed: true }
  }

  // A known tool error is also a completed result, so a retry sees the same
  // outcome. A process loss or unknown failure leaves the claim unresolved.
  const result = await runVoiceTool(input.name, input.args,
    { ...input.context, providerCallId: input.providerCallId })
  await prisma.voiceToolCall.update({ where, data: { result: result as Prisma.InputJsonValue } })
  return { result, replayed: false }
}
