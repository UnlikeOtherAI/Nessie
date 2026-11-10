/**
 * Replay: regenerate a real run's final answer from its stored working view
 * (`runs.context_view`), once as production sent it (`stored`) and once with
 * the current instructions swapped into its system anchor (`current`). The
 * work is fixed, so a replay shows how the reply changes and says nothing
 * about whether the agent would have worked differently.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { z } from 'zod'
import type { ProviderMessage } from '@nessie/runtime'
import { AGENT_BEHAVIOR_INSTRUCTIONS, AGENT_REPLY_INSTRUCTIONS } from '../../src/run/execute/agent-behavior-prompt.js'
import { PRODUCT_ACCESS_READING_NOTE } from '../../src/run/execute/product-awareness.js'
import { WRITE_REPLY_NUDGE } from './scenario-prompt.js'
import type { JudgeInput, PreparedCase } from './types.js'

/** The last line of the shared behaviour list in every release before the reply section moved to the end. */
export const OLD_BEHAVIOR_LAST_LINE =
  '- Match the register of the message you are replying to. Short casual question → short casual answer.'

const ToolCallSchema = z.object({
  toolCallId: z.string(), toolName: z.string(), arguments: z.record(z.unknown()).default({}),
})
const StoredMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: z.string().nullable().default(null),
  toolCalls: z.array(ToolCallSchema).optional(),
  toolCallId: z.string().optional(),
  reasoning: z.string().optional(),
  historicalContext: z.enum(['assistant', 'application_notice']).optional(),
})
const ExportSchema = z.object({
  manifest: z.object({
    blocks: z.array(z.object({ kind: z.string(), messages: z.array(StoredMessageSchema) })).min(1),
  }),
})
const ProductionMapSchema = z.record(z.object({ request: z.string().optional(), reply: z.string().optional() }))
export type ProductionMap = z.infer<typeof ProductionMapSchema>
type StoredMessage = z.infer<typeof StoredMessageSchema>

const SIDECAR = 'production.json'

export const readProductionMap = (path: string): ProductionMap =>
  ProductionMapSchema.parse(JSON.parse(readFileSync(path, 'utf8')))

/** Every export under a path: one file, or each `.json` in a directory other than its sidecar. */
export const listExports = (path: string): string[] => statSync(path).isDirectory()
  ? readdirSync(path).filter(name => extname(name) === '.json' && name !== SIDECAR).sort().map(name => join(path, name))
  : [path]

/** The sidecar beside an export, when there is one. */
export const sidecarFor = (exportPath: string): ProductionMap => {
  const path = join(dirname(exportPath), SIDECAR)
  try {
    return readProductionMap(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const toProvider = (message: StoredMessage): ProviderMessage => {
  if (message.role === 'assistant') {
    return { role: 'assistant', content: message.content,
      ...(message.toolCalls?.length ? { toolCalls: message.toolCalls } : {}),
      // Kept so a DeepSeek connector can hand production's reasoning back, and
      // can quote a turn without it as context, exactly as production does.
      ...(message.reasoning ? { reasoning: message.reasoning } : {}),
      ...(message.historicalContext ? { historicalContext: message.historicalContext } : {}) }
  }
  if (message.role === 'tool') {
    if (!message.toolCallId) throw new Error('a stored tool message has no toolCallId')
    return { role: 'tool', toolCallId: message.toolCallId, content: message.content ?? '' }
  }
  return { role: message.role, content: message.content ?? '' }
}

/**
 * The stored anchor with the current instructions in it, or the stored anchor
 * itself when it already closes with the current reply section.
 */
export const rebuildAnchor = (stored: string): { anchor: string; unchanged: boolean } => {
  if (stored.trimEnd().endsWith(AGENT_REPLY_INSTRUCTIONS)) return { anchor: stored, unchanged: true }
  const at = stored.lastIndexOf(OLD_BEHAVIOR_LAST_LINE)
  if (at < 0) {
    throw new Error('the stored system anchor has neither the old behaviour list\'s last line nor the current '
      + 'reply section, so the current instructions cannot be swapped in')
  }
  const firstBreak = stored.indexOf('\n\n')
  const opening = firstBreak < 0 ? stored : stored.slice(0, firstBreak)
  if (!opening.startsWith('You are ')) throw new Error('the stored system anchor does not open with "You are …"')
  const rest = stored.slice(at + OLD_BEHAVIOR_LAST_LINE.length).trim()
  return {
    anchor: [opening, ...AGENT_BEHAVIOR_INSTRUCTIONS, rest, AGENT_REPLY_INSTRUCTIONS]
      .filter(part => part.length > 0).join('\n\n'),
    unchanged: false,
  }
}

type KindedMessage = StoredMessage & { blockKind: string }

const NOT_CONVERSATION = new Set(['instructions', 'directory'])

/**
 * Split the view at the last `request` block: the run answers that request,
 * everything before it is the conversation, and everything after it is this
 * turn's work in order, including what the person sent while the run worked
 * (`amendment`) and other turns that arrived meanwhile.
 */
const judgeInputOf = (messages: KindedMessage[], requestAt: number, requestOverride: string | undefined,
  askedForReferences: boolean): Omit<JudgeInput, 'agentInstructions'> => {
  const requestText = messages.filter(message => message.blockKind === 'request' && message.role === 'user')
    .at(-1)?.content ?? ''
  const request = requestOverride ?? requestText
  if (!request) throw new Error('the last request block holds no user message and the sidecar names no request')
  const before = messages.slice(0, requestAt)
  const after = messages.slice(requestAt).filter(message => message.blockKind !== 'request')
  const results = new Map(after.filter(message => message.role === 'tool')
    .map(message => [message.toolCallId, message.content ?? '']))
  return {
    conversationBefore: before.filter(message => (message.role === 'user' || message.role === 'assistant')
      && !NOT_CONVERSATION.has(message.blockKind) && !message.toolCalls?.length && message.content)
      .map(message => ({ role: message.role, content: message.content ?? '' })),
    request,
    workThisTurn: after.flatMap((message): JudgeInput['workThisTurn'] => {
      if (message.role === 'user' && message.content) {
        return [{ note: message.blockKind === 'amendment'
          ? `The person wrote while the agent worked: ${message.content}`
          : `Arrived in the conversation while the agent worked: ${message.content}` }]
      }
      if (message.role !== 'assistant') return []
      return [
        ...(message.content ? [{ note: `Agent progress text: ${message.content}` }] : []),
        ...(message.toolCalls ?? []).map(call => {
          const result = results.get(call.toolCallId) ?? '(no result stored)'
          return { tool: call.toolName, arguments: call.arguments, result,
            success: !result.startsWith('Tool error: ') }
        }),
      ]
    }),
    mustConvey: [],
    personAskedForReferences: askedForReferences,
  }
}

export type ReplayCase = {
  name: string
  production: string | null
  variants: PreparedCase[]
}

/** Both variants of one export, plus what production actually sent when it is known. */
export const prepareReplay = (path: string, options: {
  productionMap: ProductionMap
  askedForReferences: ReadonlySet<string>
}): ReplayCase => {
  const name = basename(path, extname(path))
  const parsed = ExportSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')))
  if (!parsed.success) throw new Error(`${path}: not a stored working view (${parsed.error.issues[0]?.message})`)
  const blocks = parsed.data.manifest.blocks
  const messages: KindedMessage[] = blocks.flatMap(block =>
    block.messages.map(message => ({ ...message, blockKind: block.kind })))
  const lastRequestBlock = blocks.map(block => block.kind).lastIndexOf('request')
  if (lastRequestBlock < 0) {
    throw new Error(`${path}: the view has no request block, so the request it answers cannot be told apart `
      + 'from the conversation before it')
  }
  const requestAt = blocks.slice(0, lastRequestBlock).reduce((count, block) => count + block.messages.length, 0)
  const anchorMessage = blocks[0]!.messages[0]
  if (anchorMessage?.role !== 'system' || !anchorMessage.content) {
    throw new Error(`${path}: the first block does not open with the system anchor`)
  }
  const last = messages.at(-1)
  const finalAnswer = last?.role === 'assistant' && !last.toolCalls?.length && last.content ? last.content : null
  const work = finalAnswer ? messages.slice(0, -1) : messages
  const sidecar = { ...sidecarFor(path), ...options.productionMap }[name]
  const { anchor, unchanged } = rebuildAnchor(anchorMessage.content)

  const provider = work.map(toProvider)
  const judge = judgeInputOf(work, requestAt, sidecar?.request, options.askedForReferences.has(name))
  const storedJudge = { ...judge, agentInstructions: anchorMessage.content }
  const operationNames = [...new Set(work.flatMap(message => message.toolCalls?.map(call => call.toolName) ?? []))]
  const nudge: ProviderMessage = { role: 'system', content: WRITE_REPLY_NUDGE }
  const base = { mode: 'replay' as const, case: name, tools: [], stream: true, operationNames,
    judge: storedJudge, expectQuiet: false }
  return {
    name,
    production: finalAnswer ?? sidecar?.reply ?? null,
    variants: [
      { ...base, variant: 'stored', messages: [...provider, nudge] },
      unchanged
        ? { ...base, variant: 'current', messages: [...provider, nudge],
          note: 'the export already carries the current instructions, so current equals stored' }
        : { ...base, variant: 'current', messages: [{ role: 'system', content: anchor }, ...provider.slice(1),
          { role: 'system', content: PRODUCT_ACCESS_READING_NOTE }, nudge],
          judge: { ...judge, agentInstructions: `${anchor}\n\n${PRODUCT_ACCESS_READING_NOTE}` } },
    ],
  }
}
