import type { PrismaClient, VoiceSession } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { TOOL_CATALOG_NAME, type LedgerIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver, UoaRosterDeps } from '@nessie/team-admin'

import type { TelephoneTool } from './telephony/ledger-telephone-bridge.js'
import { readAssistantReplies, sendVoiceHandoff, type VoiceHandoffDeps } from './voice-handoff.js'
import { VoiceSessionError } from './voice-session.js'
import { runVoiceToolCall, voiceToolDeclarations } from './voice-tools.js'

/**
 * The tools of a call whose audio runs through Nessie (a Grok voice).
 *
 * A Ledger session takes its function declarations once, in its first frame,
 * so these calls cannot browse `tool_catalog` the way a Gemini call reconnects
 * with a new setup. They declare the voice catalog's operations up front
 * instead, loaded through the same catalog receipt the Gemini route writes,
 * and run each through `runVoiceToolCall` as the person, with its idempotency
 * claim. The hand-off is the exception, as on Gemini: it posts an ordinary
 * message through `sendVoiceHandoff`. With no way to inject a later turn into
 * the session, it waits briefly for the agent's answer and returns it as the
 * result; `pa_reply` reads an answer that arrived after that.
 */

const CATALOG_TOOLS = ['web_search', 'conversation_history'] as const
const DECLARED_FROM_CATALOG = new Set<string>([...CATALOG_TOOLS, 'system_tool_feedback'])
const LOAD_CALL_ID = 'nessie-server-media-tools'
const REPLY_WAIT_MS = 25_000
const REPLY_POLL_MS = 1_500
const REPLY_MAX_CHARS = 2_400

/** Gemini's uppercase Schema types back to the JSON Schema an OpenAI-style session takes. */
const jsonSchema = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(jsonSchema)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key,
    key === 'type' && typeof nested === 'string' ? nested.toLowerCase() : jsonSchema(nested)]))
}

const HANDOFF_TOOLS: TelephoneTool[] = [
  { type: 'function', name: 'pa_send',
    description: 'Hand a request to your own longer-running work: anything you cannot answer in a sentence '
      + 'or two right now — research, multi-step tasks, changing something, or work needing tools you do not '
      + 'have here. Tell the person you are on it first. It waits briefly and returns the answer when it is '
      + 'ready; if the work is still running it says so, and pa_reply reads the answer later.',
    parameters: { type: 'object', properties: { text: { type: 'string',
      description: 'The request, written as the person would have typed it, complete enough to act on '
        + 'without the call for context.' } }, required: ['text'] } },
  { type: 'function', name: 'pa_reply',
    description: 'Read the answer to the last request you handed off with pa_send, when the person asks '
      + 'for it or you said you would check.',
    parameters: { type: 'object', properties: {} } },
]

export const serverVoiceToolDeclarations = (): TelephoneTool[] => [
  ...voiceToolDeclarations([...CATALOG_TOOLS])
    .filter(tool => DECLARED_FROM_CATALOG.has(String(tool['name'])))
    .map(tool => ({ type: 'function' as const, name: String(tool['name']),
      description: String(tool['description']),
      parameters: jsonSchema(tool['parameters']) as Record<string, unknown> })),
  ...HANDOFF_TOOLS,
]

export type ServerVoiceToolDeps = VoiceHandoffDeps & {
  ledgerIdentity: LedgerIdentityService | null
  rosterDeps: UoaRosterDeps
  personDisplays?: LivePersonDisplayResolver
}

/** Loads the declared catalog operations for this call, once; a retry replays the receipt. */
export const prepareServerVoiceTools = async (deps: ServerVoiceToolDeps, input: {
  actorContext: AuthorizedActionContext; session: VoiceSession
}): Promise<void> => {
  await runVoiceToolCall(deps.prisma, { session: input.session, name: TOOL_CATALOG_NAME,
    args: { action: 'load', operationIds: [...CATALOG_TOOLS] }, providerCallId: LOAD_CALL_ID,
    context: { actorContext: input.actorContext, ledgerIdentity: deps.ledgerIdentity, prisma: deps.prisma,
      session: input.session, rosterDeps: deps.rosterDeps } })
}

type Anchor = { createdAt: Date; id: string; rootMessageId: string | null }

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** One call's tool runner. The latest hand-off is the call's own state, never a module's. */
export const createServerVoiceToolRunner = (deps: ServerVoiceToolDeps, input: {
  session: VoiceSession
  log: Parameters<typeof sendVoiceHandoff>[1]['log']
  /** A freshly verified caller for each tool, since a call outlives one request. */
  currentActor: () => Promise<AuthorizedActionContext>
  replyWaitMs?: number
}) => {
  const { session } = input
  let anchor: Anchor | null = null

  const latestReply = async (actorContext: AuthorizedActionContext) => {
    if (!anchor) return null
    const replies = await readAssistantReplies(deps.prisma, { anchor,
      organizationId: actorContext.tenant.organizationId, threadId: session.threadId,
      viewerUserId: actorContext.actor.actorId, teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity, sourceActor: actorContext,
      ...(deps.personDisplays ? { personDisplays: deps.personDisplays } : {}) })
    const text = replies.map(reply => reply.text.trim()).filter(Boolean).join('\n\n')
    return text ? text.slice(0, REPLY_MAX_CHARS) : null
  }

  const stillWorking = { ok: true, status: 'working',
    note: 'The work is still running and its answer will appear in this conversation. '
      + 'Tell the person, and call pa_reply if they ask for it during the call.' }

  const run = async (name: string, args: Record<string, unknown>, providerCallId: string,
    actorContext: AuthorizedActionContext): Promise<Record<string, unknown>> => {
    if (name === 'pa_send') {
      const text = typeof args['text'] === 'string' ? args['text'].trim() : ''
      if (!text) return { ok: false, error: 'No request text was provided.' }
      const sent = await sendVoiceHandoff(deps, { actorContext, session, text, log: input.log,
        clientMessageId: providerCallId.slice(0, 200) })
      const message = await deps.prisma.message.findFirst({ where: { id: sent.messageId,
        threadId: session.threadId }, select: { createdAt: true, id: true, rootMessageId: true } })
      if (!message) return { ok: false, error: 'The request could not be handed off.' }
      anchor = message
      const deadline = Date.now() + (input.replyWaitMs ?? REPLY_WAIT_MS)
      while (Date.now() < deadline) {
        await sleep(REPLY_POLL_MS)
        const answer = await latestReply(await input.currentActor())
        if (answer) return { ok: true, answer }
      }
      return stillWorking
    }
    if (name === 'pa_reply') {
      if (!anchor) return { ok: false, error: 'Nothing has been handed off on this call.' }
      const answer = await latestReply(actorContext)
      return answer ? { ok: true, answer } : stillWorking
    }
    const answer = await runVoiceToolCall(deps.prisma, { session, name, args, providerCallId,
      context: { actorContext, ledgerIdentity: deps.ledgerIdentity, prisma: deps.prisma, session,
        rosterDeps: deps.rosterDeps } })
    return answer.result
  }

  return async (name: string, args: unknown, providerCallId: string): Promise<string> => {
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      return JSON.stringify({ ok: false, error: 'Tool arguments must be an object.' })
    }
    try {
      return JSON.stringify(await run(name, args as Record<string, unknown>, providerCallId,
        await input.currentActor()))
    } catch (error) {
      // A known refusal is told to the model so the call carries on; anything
      // else is a fault and ends the call rather than being spoken over.
      if (error instanceof VoiceSessionError) return JSON.stringify({ ok: false, error: error.message })
      throw error
    }
  }
}
