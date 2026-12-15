import { captureApiFault } from '../lib/api-faults.js'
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
import Ajv2020 from 'ajv/dist/2020.js'
import { loadAgentToolCatalog } from '@nessie/team-admin'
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
  buildDesignerFormContext,
  buildDesignerSystemPrompt,
  DESIGNER_TOOLS,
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
const ajv = new Ajv2020.default()
const validators = new Map(DESIGNER_TOOLS.map(({ function: tool }) =>
  [tool.name, ajv.compile<Record<string, unknown>>(tool.parameters)]))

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
  else {
    captureApiFault(error, 'designer', 'stream_failed', reply.request)
    reply.log.error({ designer, err: error, provider: providerFailureDetails(error) }, 'designer_chat_failed')
  }
  writeSseEvent(reply, 'error', { code })
}

/** A turn that ended with no words is shown as a failure, so it is reported as one. */
export const reportDesignerEmptyAnswer = (reply: FastifyReply, designer: string): void => {
  captureApiFault(new Error('designer_chat_empty_answer'), 'designer', 'empty_stream', reply.request)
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
    ).catch((error: unknown) => {
      captureApiFault(error, 'designer', 'executor_catalogue_failed', reply.request)
      return null
    }),
  ])
  const eligibleToolIds = new Set(catalogue.togglable.map((tool) => tool.key))
  const catalog = createDesignerToolCatalog({
    catalogue, executors, models: input.availableModels,
    readOnly: input.pageContext?.actions.length === 0,
    webSearchAvailable: isWebSearchConfigured(usageContext.ledgerIdentity),
  })

  openEventStream(reply, corsHeaders)

  const messages: ChatLoopMessage[] = [
    {
      role: 'system',
      content: buildDesignerSystemPrompt({
        ...(input.quickSetup ? { quickSetup: true } : {}),
        webSearchAvailable: isWebSearchConfigured(
          usageContext.ledgerIdentity,
        ),
      }),
    },
    { role: 'user', content: buildDesignerFormContext(input) },
    ...input.messages.map((m) => ({
      role: m.role as 'assistant' | 'user',
      content: m.content,
    })),
  ]

  let declared = new Set<string>()
  let changed = false
  let canRetryDraft = Boolean(input.quickSetup && input.pageContext?.actions.length !== 0)
  let provisionalText = ''
  let hasVisibleText = false
  const sendText = (content: string): void => {
    if (content.trim()) hasVisibleText = true
    writeSseEvent(reply, 'text.delta', { content })
  }
  const flushText = (): void => {
    if (provisionalText) sendText(provisionalText)
    provisionalText = ''
  }
  const answer = async (tc: ChatToolCall): Promise<string> => {
    if (!declared.has(tc.name) || (tc.name !== TOOL_CATALOG_NAME && !catalog.isActive(tc.name))) {
      return catalog.hasOperation(tc.name)
        ? 'This operation was not loaded for that turn. Load it with tool_catalog, then retry.'
        : 'That operation is unavailable here. To edit the draft, call its form controls.'
    }
    let args: unknown
    try {
      args = JSON.parse(tc.argsBuffer)
    } catch { return 'No change. Send a JSON object matching the tool schema.' }
    if (tc.name === TOOL_CATALOG_NAME) {
      if (!args || typeof args !== 'object' || Array.isArray(args)) return 'Invalid catalog arguments.'
      return catalog.execute(args as Record<string, unknown>).output
    }
    const validate = validators.get(tc.name)
    if (!validate || !validate(args)) return 'No change. Check the required arguments in the tool schema.'
    if (tc.name === 'web_search') {
      const query = args.query as string
      writeSseEvent(reply, 'status', { message: `Searching: ${query}` })
      return executeWebSearch(query, usageContext, tc.id)
    }

    if (tc.name === 'set_model' && !input.availableModels?.some(
      (option) => option.provider === args.provider && option.model === args.model,
    )) return 'No change. Choose a provider and model from the available-models guide.'
    let toolIds: string[] = []
    if (tc.name === 'set_tool_selection') toolIds = args.toolIds as string[]
    if (tc.name === 'toggle_tool') toolIds = [args.toolId as string]
    if (tc.name === 'batch_toggle_tools') {
      toolIds = (args.tools as { toolId: string }[]).map((tool) => tool.toolId)
    }
    if (toolIds.some((id) => !eligibleToolIds.has(id))) {
      return 'No change. Choose ordinary tool keys from the agent-tool-options guide.'
    }
    // The start event reveals the owning control. Both events wait for the
    // complete, validated call so an invalid argument cannot erase a field.
    writeSseEvent(reply, 'tool_call.start', { id: tc.id, name: tc.name })
    writeSseEvent(reply, 'tool_call.done', { id: tc.id, name: tc.name, args })
    changed = true
    flushText()
    return 'Field updated on the unsaved draft. Sharing did not change. If privacy was requested, '
      + 'tell the owner to switch off Shared with the team under Advanced → Access before saving.'
  }

  try {
    // Multi-turn loop: if the model calls web_search, execute it
    // and feed results back for another turn.
    const { stalled } = await runToolRounds({
      messages,
      gone: () => reply.raw.destroyed,
      turn: () => {
        // The catalog's loaded operations change between rounds; each turn declares what is loaded now.
        const snapshot = catalog.snapshot()
        declared = new Set(snapshot.descriptors.map((tool) => tool.toolName))
        return streamModelTurn(reply, {
          messages,
          model: resolveDesignerModel(modelClient),
          modelClient,
          streams: () => false,
          onText: (content) => {
            if (canRetryDraft && !changed) provisionalText += content
            else sendText(content)
          },
          tools: designerDeclarations(snapshot),
          usageContext: { ...usageContext, model: usageContext.designerModel, systemComponent: 'designer' },
        })
      },
      retryWithoutCalls: () => {
        if (!canRetryDraft || changed) return false
        canRetryDraft = false
        provisionalText = ''
        // Only the server's outcome is added to its own instructions. The
        // original request and editable form keep their roles on the retry.
        messages[0] = { ...messages[0]!, content: `${messages[0]!.content}\n\n`
          + 'The last attempt ended without changing a draft field. If the person asked for a draft, '
          + 'call the name, role and instruction controls now. Use the current model when they ask for '
          + 'the deployment default. If they asked for advice, answer their question. '
          + 'Describe a change only after a control accepts it.' }
        return true
      },
      // A refusal also goes back to the model so it can correct the call.
      answers: () => true,
      answer,
      // Signal that search is complete and model will continue
      afterRound: () => writeSseEvent(reply, 'status', { message: 'Processing results...' }),
    })
    flushText()
    if (stalled && changed) writeSseEvent(reply, 'status', {
      message: 'The draft has updates, but the assistant needs another message to finish explaining them.',
    })
    if (!hasVisibleText && !changed) reportDesignerEmptyAnswer(reply, 'agent')
  } catch (error) {
    reportDesignerFailure(reply, error, 'agent')
  }

  writeSseEvent(reply, 'done', {})
  reply.raw.end()
}
