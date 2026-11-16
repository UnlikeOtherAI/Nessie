import {
  attributionFromActorContext,
  completeLedgerAttribution,
  isCreditsExhaustedError,
  providerFailureDetails,
  runWebSearch,
  WebSearchError,
  TOOL_CATALOG_NAME,
  type ModelClient,
} from '@nessie/runtime'
import { AgentStoreSearchInputSchema, loadAgentToolCatalog, searchAgentStoreForConversation } from '@nessie/team-admin'
import { listExecutorCatalogueFacts } from '@nessie/executor-manage'
import type { FastifyReply } from 'fastify'
import {
  openEventStream,
  runToolRounds,
  streamModelTurn,
  writeSseEvent,
  type ChatLoopMessage,
  type ChatToolCall,
} from './chat-tool-loop.js'
import { isWebSearchConfigured } from './web-search.js'
import {
  buildDesignerSystemPrompt,
  type DesignerChatInput,
} from './designer-prompt.js'
import { createDesignerToolCatalog, designerDeclarations } from './designer-tool-catalog.js'
import type { DesignerUsageContext } from './designer-usage.js'

/**
 * The model the sidebar Designer answers on: the deployment's configured chat
 * model. It was once the literal `gpt-5-mini`, a guaranteed 403 on any
 * deployment whose provider is not OpenAI. The Designer's home conversation
 * runs on its blueprint's tier instead (`modelTier`).
 */
export const resolveDesignerModel = (modelClient: ModelClient): string => modelClient.chatModel
// Five independent draft fields plus a final prose turn. Tool choices are
// batched, so this is enough for a complete ordinary draft without an
// unbounded model conversation.
const MAX_TOOL_ROUNDS = 10
const DESIGNER_FORM_TOOLS = new Set([
  'set_name', 'set_role', 'set_system_prompt', 'set_model', 'set_tool_selection', 'toggle_tool', 'batch_toggle_tools',
])

const hasValidToolSelection = (
  argsBuffer: string,
  eligibleToolIds: ReadonlySet<string>,
): boolean => {
  try {
    const args = JSON.parse(argsBuffer) as { toolIds?: unknown }
    return Array.isArray(args.toolIds)
      && args.toolIds.every((toolId) => typeof toolId === 'string' && eligibleToolIds.has(toolId))
  } catch {
    return false
  }
}

export type DesignerErrorCode = 'CREDITS_EXHAUSTED' | 'UNAVAILABLE'

export const designerErrorCodeFor = (error: unknown): DesignerErrorCode =>
  isCreditsExhaustedError(error) ? 'CREDITS_EXHAUSTED' : 'UNAVAILABLE'

/**
 * A designer answers on an already-open 200 event stream, so its failures never
 * become an HTTP error response the API's Sentry reporting would see. Log them
 * here: an empty credit balance is expected (warn), anything else is an error
 * that reaches Sentry through the Pino integration with its provider status.
 */
export const reportDesignerFailure = (reply: FastifyReply, error: unknown, designer: string): void => {
  const code = designerErrorCodeFor(error)
  if (code === 'CREDITS_EXHAUSTED') reply.log.warn({ designer }, 'designer_chat_credits_exhausted')
  else reply.log.error({ designer, err: error, provider: providerFailureDetails(error) }, 'designer_chat_failed')
  writeSseEvent(reply, 'error', { code })
}

/** A turn that ended with no words is shown as a failure, so it is reported as one. */
export const reportDesignerEmptyAnswer = (reply: FastifyReply, designer: string): void => {
  reply.log.error({ designer }, 'designer_chat_empty_answer')
  writeSseEvent(reply, 'error', { code: 'UNAVAILABLE' })
}

/**
 * The sidebar's web search is the builtin's, not a second one.
 *
 * It used to scrape DuckDuckGo's HTML results page directly — a third-party
 * call with no Ledger provenance, predating and violating the Ledger-only rule
 * `AGENTS.md` states for `web_search`. It now runs the same `runWebSearch`
 * (moved into `@nessie/runtime` so both processes call one implementation),
 * against whichever Ledger search route the deployment configures, carrying
 * `LEDGER_PROXY_TOKEN` and the signed identity headers. A deployment without
 * Ledger degrades honestly: no results and a sentence saying why. There is
 * deliberately no scraping fallback.
 */

const WEB_SEARCH_UNAVAILABLE =
  'Web search is not configured on this deployment, so there are no results. '
  + 'Say so plainly rather than guessing.'

const executeWebSearch = async (
  query: string,
  usageContext: DesignerUsageContext,
  toolCallId: string,
): Promise<string> => {
  if (!isWebSearchConfigured(usageContext.ledgerIdentity)) {
    return WEB_SEARCH_UNAVAILABLE
  }
  try {
    const output = await runWebSearch(query, {
      attribution: completeLedgerAttribution(
        attributionFromActorContext(usageContext.actorContext, {
          systemComponent: 'designer',
        }),
      ),
      ledgerIdentity: usageContext.ledgerIdentity,
      toolCallId,
    })
    return output.text
  } catch (error) {
    if (error instanceof WebSearchError) {
      return `The web search for "${query}" failed just now, so there are no `
        + 'results. Say so rather than guessing.'
    }
    throw error
  }
}

/**
 * The store read `agent_store_search` makes in a run, here as the person whose
 * session this is: the same function over the same visibility rule, which is
 * what `GET /api/agent-store/listings` answers this person. Read-only — this
 * face cannot hire.
 */
const executeAgentStoreSearch = async (argsBuffer: string, usageContext: DesignerUsageContext): Promise<string> => {
  let args: unknown
  try {
    args = JSON.parse(argsBuffer || '{}')
  } catch {
    return 'Invalid Agents for hire search arguments.'
  }
  const parsed = AgentStoreSearchInputSchema.safeParse(args)
  if (!parsed.success) return 'Invalid Agents for hire search arguments: use query, category, audience, limit and offset.'
  const { text } = await searchAgentStoreForConversation(usageContext.prisma, usageContext.actorContext, parsed.data)
  return text
}

export const streamDesignerChat = async (
  reply: FastifyReply,
  input: DesignerChatInput,
  modelClient: ModelClient,
  usageContext: DesignerUsageContext,
  corsHeaders: Record<string, string>,
): Promise<void> => {
  // The organisation's live tool catalogue, read here rather than trusted from
  // the browser: the two faces of the Designer must enumerate tools from one
  // source, and this is the member-safe projection `agent_tool_catalog` uses.
  // Read BEFORE the stream opens, so a database failure is an ordinary route
  // error rather than a half-written event stream.
  // The executors are read here for the same reason and in the same breath:
  // this face has no tools, so if the block does not carry them the Designer
  // cannot know a paired machine exists. Best-effort, exactly as the worker
  // face reads them — `null` is "could not be read", never "there are none".
  const [catalogue, executors] = await Promise.all([
    loadAgentToolCatalog(usageContext.prisma, {
      organizationId: usageContext.actorContext.tenant.organizationId,
    }),
    listExecutorCatalogueFacts(
      usageContext.prisma,
      usageContext.actorContext,
    ).catch(() => null),
  ])
  const eligibleToolIds = new Set(catalogue.togglable.map((tool) => tool.key))
  const catalog = createDesignerToolCatalog({
    catalogue, executors, models: input.availableModels,
    webSearchAvailable: isWebSearchConfigured(usageContext.ledgerIdentity),
  })

  openEventStream(reply, corsHeaders)

  const messages: ChatLoopMessage[] = [
    {
      role: 'system',
      content: buildDesignerSystemPrompt({
        availableModels: input.availableModels,
        catalogue,
        executors,
        formState: input.formState,
        organizationId: usageContext.actorContext.tenant.organizationId,
        ...(input.pageContext ? { pageContext: input.pageContext } : {}),
        ...(input.quickSetup ? { quickSetup: true } : {}),
        webSearchAvailable: isWebSearchConfigured(
          usageContext.ledgerIdentity,
        ),
      }),
    },
    ...input.messages.map((m) => ({
      role: m.role as 'assistant' | 'user',
      content: m.content,
    })),
  ]

  /** One call's result: the catalog's own answer, a search's results, or the form's acknowledgement. */
  const answer = async (tc: ChatToolCall): Promise<string> => {
    if (tc.name === TOOL_CATALOG_NAME) {
      let result = { output: 'Invalid catalog arguments.', success: false }
      try {
        result = catalog.execute(JSON.parse(tc.argsBuffer) as Record<string, unknown>)
      } catch { /* Invalid JSON. */ }
      return result.output
    }
    if (!catalog.isActive(tc.name)) {
      return 'That operation is available in the catalog but is not loaded. Load it with tool_catalog, then retry.'
    }
    if (tc.name === 'web_search') {
      let query = ''
      try {
        const args = JSON.parse(tc.argsBuffer) as { query?: string }
        query = args.query ?? ''
      } catch {
        query = tc.argsBuffer
      }

      writeSseEvent(reply, 'status', {
        message: `Searching: ${query}`,
      })

      return executeWebSearch(query, usageContext, tc.id)
    }
    if (tc.name === 'agent_store_search') {
      writeSseEvent(reply, 'status', { message: 'Looking in Agents for hire' })
      return executeAgentStoreSearch(tc.argsBuffer, usageContext)
    }
    // Non-search tool calls get a simple ack so the model can continue
    return DESIGNER_FORM_TOOLS.has(tc.name)
      ? 'Draft update was sent for review by the form.'
      : 'Done.'
  }

  try {
    // Multi-turn loop: if the model calls web_search, execute it
    // and feed results back for another turn.
    const { exhausted, hasText } = await runToolRounds({
      messages,
      maxRounds: MAX_TOOL_ROUNDS,
      turn: () => {
        // The catalog's loaded operations change between rounds; each turn declares what is loaded now.
        const snapshot = catalog.snapshot()
        const visibleToolNames = new Set(snapshot.descriptors.map((tool) => tool.toolName))
        return streamModelTurn(reply, {
          messages,
          model: resolveDesignerModel(modelClient),
          modelClient,
          streams: (name) => name !== TOOL_CATALOG_NAME && visibleToolNames.has(name),
          tools: designerDeclarations(snapshot),
          usageContext: { ...usageContext, model: usageContext.designerModel, systemComponent: 'designer' },
        })
      },
      // Every recognised form update gets an acknowledgement and another
      // bounded turn. Sequential-tool models otherwise stop after `set_name`
      // and never reach role, prompt, or tool judgement. Unknown calls remain
      // terminal rather than being silently treated as designer actions.
      answers: (toolCalls) => toolCalls.every((tc) =>
        (tc.name === TOOL_CATALOG_NAME || catalog.hasOperation(tc.name))
        && (tc.name !== 'set_tool_selection' || hasValidToolSelection(tc.argsBuffer, eligibleToolIds))),
      answer,
      // Signal that search is complete and model will continue
      afterRound: () => writeSseEvent(reply, 'status', { message: 'Processing results...' }),
    })
    if (exhausted) writeSseEvent(reply, 'status', {
      message: 'The draft has updates, but the assistant needs another message to finish explaining them.',
    })
    if (!hasText) reportDesignerEmptyAnswer(reply, 'agent')
  } catch (error) {
    reportDesignerFailure(reply, error, 'agent')
  }

  writeSseEvent(reply, 'done', {})
  reply.raw.end()
}
