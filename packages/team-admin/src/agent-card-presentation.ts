import type { Prisma } from '@prisma/client'
import {
  choiceOptionLetter,
  type AgentCardBlock,
  type AgentCardSpec,
  type PresentedAgentCardBlock,
} from '@nessie/schemas'

import type { AgentCardValue } from './agent-card-values.js'
import { choiceAnswerParts, choiceAnswerWords, choiceQuestionNote } from './agent-card-choice-text.js'

/**
 * How a card reads as plain text, in the three places one is needed.
 *
 * Shared because the worker writes the card's message content and its context
 * note while the API writes the response message, and all three describe the
 * same object; two formatters would drift the moment a block type is added.
 */

const formatValue = (value: AgentCardValue): string => {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return Array.isArray(value) ? value.join(', ') : String(value)
}

const blockLines = (block: AgentCardBlock, title: string): string[] => {
  switch (block.type) {
    case 'text':
      return [block.markdown]
    case 'fields':
      return block.items.map((item) => `${item.label}: ${item.value}`)
    case 'chips':
      return [block.label ? `${block.label}: ${block.items.join(', ')}` : block.items.join(', ')]
    case 'diagram': {
      const name = (id: string) => block.nodes.find((node) => node.id === id)!.label
      return [
        'Proposed operating plan (not applied):',
        ...block.nodes.map((node) => `${node.label} (${node.systemScope ?? node.kind}, ${node.status}): ${node.detail}`),
        ...block.edges.map((edge) => `${name(edge.from)} → ${name(edge.to)} `
          + `(${edge.kind}, ${edge.status}) — ${edge.label}: ${edge.detail}`),
      ]
    }
    // Folded on screen, never folded here: this text is the card's message
    // content, which is what search, a push preview and the model's own
    // transcript window get instead of the card. Hiding the detail from them
    // would make an agent's approved tool list unreadable everywhere but the
    // one client that can expand it.
    case 'details':
      return [`${block.summary}:`, ...block.blocks.flatMap(child => blockLines(child, title))]
    case 'image':
      return [block.caption ? `[image: ${block.alt} — ${block.caption}]` : `[image: ${block.alt}]`]
    case 'link':
      return [`${block.label}: ${block.href}`]
    // The question and its lettered options: a person may answer "B" in the
    // chat, and whoever reads this text has to know what B was.
    case 'choice': {
      const instruction = block.mode === 'single' ? 'Choose one' : 'Choose any'
      return [
        block.label === title ? instruction : `${block.label} (${instruction.toLowerCase()})`,
        ...block.options.map((option, index) =>
          `${choiceOptionLetter(index)}) ${option.label}${option.description ? ` — ${option.description}` : ''}`),
      ]
    }
    case 'input':
    case 'portrait':
    case 'secret':
      return []
    default: {
      // Exhaustiveness: a new block type must decide how it reads as text.
      const never: never = block
      return never
    }
  }
}

const inputLabels = (spec: AgentCardSpec): string[] =>
  spec.blocks.flatMap((block) =>
    block.type === 'input'
      ? [block.label]
      : block.type === 'secret'
        ? [`${block.label} (secret)`]
        : [],
  )

/**
 * The card's message content. This is what search, push previews, other
 * clients and the model's transcript window see, so it has to say everything
 * the card says apart from its interactivity.
 */
export const renderAgentCardPlainText = (spec: AgentCardSpec): string => {
  const lines: string[] = []
  // The covering note leads, because it is the agent's own sentence and it is
  // what a search hit or a push preview should open with — on screen it sits
  // above the card's header for the same reason.
  if (spec.message) lines.push(spec.message, '')
  lines.push(spec.service ? `${spec.service.label} — ${spec.title}` : spec.title)
  if (spec.subtitle) lines.push(spec.subtitle)

  const body = spec.blocks.flatMap(block => blockLines(block, spec.title))
  if (body.length > 0) lines.push('', ...body)

  const asks = inputLabels(spec)
  if (asks.length > 0) lines.push('', `Asks for: ${asks.join(', ')}`)

  lines.push('', `Buttons: ${spec.actions.map((action) => action.label).join(', ')}`)
  return lines.join('\n')
}

/**
 * The response message's content: what the person pressed, and what they
 * entered, field by field in the card's own order. A choice reads as the
 * labels of the options chosen — never their values — with the person's own
 * words in quotation marks after them.
 */
export const renderAgentCardResponseText = (input: {
  actionLabel: string
  values: Record<string, AgentCardValue>
  ownAnswers?: Record<string, string>
  secretKeys: string[]
  spec: AgentCardSpec
}): string => {
  const parts = input.spec.blocks.flatMap((block): string[] => {
    if (block.type === 'input') {
      const value = input.values[block.key]
      return value === undefined ? [] : [`${block.label}: ${formatValue(value)}`]
    }
    if (block.type === 'choice') {
      const words = choiceAnswerWords(block, input.values[block.key], input.ownAnswers?.[block.key])
      return words ? [`${block.label}: ${words}`] : []
    }
    // A secret is reported as provided and never by value — here least of all,
    // because this string is a durable message in the conversation.
    if (block.type === 'secret') return input.secretKeys.includes(block.key) ? [`${block.label}: provided`] : []
    return []
  })

  return parts.length > 0 ? `${input.actionLabel} · ${parts.join(' · ')}` : input.actionLabel
}

type AgentCardResponseBasisWriter = Pick<Prisma.TransactionClient, 'messageBasisScope'>

/**
 * A card response can contain every value a person entered, so it is at least
 * as sensitive as the card that requested those values. Copy the source
 * message's basis in the response transaction rather than trusting every card
 * caller to remember the disclosure boundary.
 */
export const inheritAgentCardResponseBasis = async (
  tx: AgentCardResponseBasisWriter,
  input: {
    organizationId: string
    responseMessageId: string
    sourceBasis: readonly { scopeId: string; scopeType: string }[]
  },
): Promise<void> => {
  if (input.sourceBasis.length === 0) return
  await tx.messageBasisScope.createMany({
    data: input.sourceBasis.map((scope) => ({
      messageId: input.responseMessageId,
      organizationId: input.organizationId,
      scopeId: scope.scopeId,
      scopeType: scope.scopeType,
    })),
    // A basis is a set. This also keeps the helper safe for a caller that
    // combines an inherited basis with another structural restriction.
    skipDuplicates: true,
  })
}

/**
 * A card a respondent answered in a chat message instead of pressing it
 * (docs/standards/agent-cards.md → "A typed reply answers a waiting card").
 * Structural: such an answer took no action, so the row holds a response
 * message and no action key — every press, and a typed answer that took a
 * prepared button, writes the key of the action it took.
 */
export const isAgentCardChatAnswer = (card: {
  resolvedActionKey: string | null
  responseMessageId: string | null
  status: string
}): boolean =>
  Boolean(card.responseMessageId)
  && !card.resolvedActionKey
  && (card.status === 'resolved' || card.status === 'cancelled')

export type AgentCardNoteState = {
  spec: AgentCardSpec
  status: 'open' | 'resolved' | 'expired' | 'cancelled'
  expiresAt: Date | null
  resolvedActionKey: string | null
  resolvedAtLabel: string | null
  resolvedByName: string | null
  resolutionValues: Record<string, AgentCardValue>
  /** Key → the person's own words for a choice (`AgentCard.resolutionOwnAnswers`). */
  ownAnswers?: Record<string, string>
  /**
   * A respondent answered in a chat message instead of pressing
   * (`isAgentCardChatAnswer`): resolved, the message is the answer; cancelled,
   * the card could not be answered in words and nothing on it was given.
   */
  answeredInChat?: boolean
  secretKeys: string[]
  /** A server-written line per secret key in place of "provided" — a page password's fill id. */
  secretNotes?: Record<string, string>
  waitingForNames: string[]
  /** The tool each prepared button runs, by action key (`AgentCard.preparedActions`). */
  preparedTools?: Record<string, string>
  /** How the pressed button's prepared call went, once a run has taken it. */
  preparedOutcome?: 'running' | 'succeeded' | 'handed_to_model'
}

/**
 * The line joined beside a card message's content in the model's context —
 * exactly where the attachment inventory line goes. Computed at render time
 * from the row, so a resolved card reads as resolved in every later run
 * without anybody rewriting the message.
 */
export const buildAgentCardStateNote = (state: AgentCardNoteState): string => {
  const parts = [`card "${state.spec.title}"`]
  const choices = state.spec.blocks.flatMap((block) => (block.type === 'choice' ? [block] : []))
  const who = state.resolvedByName ?? 'someone'
  const when = state.resolvedAtLabel ? ` ${state.resolvedAtLabel}` : ''

  if (state.status === 'open') {
    const buttons = state.spec.actions.map(action => {
      const tool = state.preparedTools?.[action.key]
      return tool ? `${action.label} (runs ${tool})` : action.label
    })
    parts.push(`buttons: ${buttons.join(', ')}`)
    parts.push(
      state.waitingForNames.length > 0
        ? `open, waiting for ${state.waitingForNames.join(', ')}`
        : 'open, nobody has pressed yet',
    )
    if (state.expiresAt) parts.push(`expires ${state.expiresAt.toISOString()}`)
    parts.push(...choices.map(choiceQuestionNote))
  } else if (state.answeredInChat && state.status === 'resolved') {
    // Server-written, so the model never has to guess why there is no value.
    parts.push(`answered in chat by ${who}${when}: their message after this card is the answer, in their own words`)
  } else if (state.answeredInChat && state.status === 'cancelled') {
    parts.push(`closed unanswered: ${who} replied in chat${when} instead, so nothing on this card was given or done `
      + '(no secret was provided and no sign-in was confirmed); read their message, and post the card again '
      + 'if it is still needed')
  } else if (state.status === 'resolved') {
    const action = state.spec.actions.find((candidate) => candidate.key === state.resolvedActionKey)
    parts.push(`resolved: ${action?.label ?? state.resolvedActionKey ?? 'answered'} by ${who}${when}`)
    const choiceKeys = new Set(choices.map((block) => block.key))
    for (const [key, value] of Object.entries(state.resolutionValues)) {
      if (!choiceKeys.has(key)) parts.push(`${key}=${formatValue(value)}`)
    }
    for (const block of choices) {
      const answer = choiceAnswerParts(block, state.resolutionValues[block.key], state.ownAnswers?.[block.key])
      if (answer) parts.push(`${block.key}=${answer}`)
    }
    for (const key of state.secretKeys) parts.push(`secret "${key}": ${state.secretNotes?.[key] ?? 'provided'}`)
    const tool = state.resolvedActionKey ? state.preparedTools?.[state.resolvedActionKey] : undefined
    if (tool && state.preparedOutcome) {
      parts.push(state.preparedOutcome === 'succeeded'
        ? `${tool} ran as prepared and succeeded`
        : state.preparedOutcome === 'running'
        ? `${tool} started as prepared`
        : `${tool} did not finish as prepared; the agent took over`)
    } else if (tool) {
      parts.push(`selected prepared call ${tool}; execution not yet recorded`)
    }
  } else {
    parts.push(state.status)
    if (state.resolvedActionKey) {
      const selected = state.spec.actions.find(action => action.key === state.resolvedActionKey)
      parts.push(`selected ${selected?.label ?? state.resolvedActionKey} by ${who}${when}`)
    }
  }

  return `[${parts.join(' · ')}]`
}

/**
 * Strip a spec down to what a client may see: a secret block's destination is
 * an instance id, which is not the viewer's business — they only need to know
 * the field is a secret and roughly where it goes.
 */
export const presentAgentCardBlocks = (
  spec: AgentCardSpec,
  secretDestinationLabels: Record<string, string>,
): PresentedAgentCardBlock[] =>
  spec.blocks.map((block) =>
    block.type === 'secret'
      ? {
          type: 'secret' as const,
          key: block.key,
          label: block.label,
          ...(block.help === undefined ? {} : { help: block.help }),
          destinationLabel: secretDestinationLabels[block.key] ?? 'the encrypted credential store',
        }
      : block,
  )
