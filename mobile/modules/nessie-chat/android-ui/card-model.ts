import {
  AGENT_CARD_DEFAULT_INPUT_MAX_CHARS,
  AgentCardMessageMetadataSchema,
  AgentCardRespondBodySchema,
  agentCardFieldIsVisible,
  readChatComponents,
  readIntegrationUiCards,
  type AgentCardPresenter,
  type AgentCardRespondBody,
  type AgentCardChoiceBlock,
  type PresentedAgentCardBlock,
} from '@nessie/schemas/chat-cards'
import { isChatId, record as object } from './conversation-model'

export type CardPalette = Readonly<Record<string, string>>
export type CardRecord = Record<string, unknown>
export type CardAnswer = NonNullable<AgentCardRespondBody['values']>[string]
export type CardForm = {
  values: Record<string, CardAnswer>
  ownAnswers: Record<string, string>
  secrets: Record<string, string>
}
export type CardAction = AgentCardPresenter['actions'][number]

/** The installed chat bridge opens this message in the selected team's existing presenter. */
export function messageCardTarget(channelId: unknown, message: CardRecord): string | undefined {
  const ids = [channelId, message.threadId, message.rootMessageId ?? message.id, message.id]
  return ids.every(isChatId) ? ids.join('/') : undefined
}

function dmConversationRef(message: CardRecord, channelId?: unknown, agentId?: string) {
  const pointer = object(object(message.metadata).conversationRef)
  if (message.role !== 'assistant' || pointer.schemaVersion !== 1 || Object.keys(pointer).length !== 4
    || !isChatId(agentId) || pointer.agentId !== agentId || !isChatId(channelId) || pointer.channelId !== channelId
    || !isChatId(pointer.threadId) || pointer.threadId === message.threadId) return
  return { threadId: pointer.threadId, agentId, channelId }
}

export function messageCardPresentation(message: CardRecord, channelId?: unknown, dmAgentId?: string) {
  if (message.restricted === true || message.deletedAt) return undefined
  const { id, threadId, role, metadata, chatSurface } = message
  if (typeof id !== 'string' || typeof threadId !== 'string') return undefined
  // The API projects custom cards for this viewer. The web presenter owns their data and actions.
  const reference = dmConversationRef(message, channelId, dmAgentId)
  const order = chatSurface === undefined ? ['IntegrationResults', 'AgentCard', 'Conversation'] as const
    : readChatComponents(chatSurface, id, threadId)
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as CardRecord : undefined
  const pointer = AgentCardMessageMetadataSchema.shape.agentCard.safeParse(record?.agentCard)
  const cardId = order?.includes('AgentCard') && pointer.success ? pointer.data.cardId : undefined
  const results = order?.includes('IntegrationResults') ? readIntegrationUiCards(record) : []
  const components = order?.filter(name => name === 'AgentCard' ? Boolean(cardId)
    : name === 'IntegrationResults' ? results.length > 0
      : name === 'Conversation' ? Boolean(reference) || chatSurface !== undefined : true)
  const notice = record?.orchestrationNotice
  const needsBilling = role === 'assistant' && notice !== null && typeof notice === 'object'
    && 'kind' in notice && notice.kind === 'credits_exhausted'
  return {
    components,
    reference,
    cardId,
    results,
    needsWeb: needsBilling || message.requiresConfirmation === true || message.restrictedSources === true
      || Boolean(components?.some(name => name !== 'AgentCard' && name !== 'IntegrationResults'
        && !(name === 'Conversation' && reference))),
  }
}

export function requiresWebAgentCard(card: AgentCardPresenter): boolean {
  return Boolean(card.browserLogin || card.portrait || card.mailCompose || card.clientsQuestion
    || card.service?.key === 'mail' || card.blocks.some(block => block.type === 'portrait'
      || (block.type === 'secret' && block.delivery === 'page'))
    || card.actions.some(action => action.collectsValues || (action.href && action.submits)
      || (action.key === 'review' && !action.href)))
}

export function agentCardForm(card: AgentCardPresenter): CardForm {
  const values: CardForm['values'] = Object.create(null)
  for (const block of card.blocks) {
    if (block.type === 'input' && block.default !== undefined) values[block.key] = block.default
  }
  return { values, ownAnswers: Object.create(null), secrets: Object.create(null) }
}

export const cardField = <Value>(fields: Record<string, Value>, key: string): Value | undefined =>
  Object.hasOwn(fields, key) ? fields[key] : undefined

export const chosenValues = (value: CardAnswer | undefined): readonly string[] =>
  Array.isArray(value) ? value : typeof value === 'string' && value ? [value] : []

export function chooseCardAnswer(block: AgentCardChoiceBlock, form: CardForm, value: string): CardForm {
  const chosen = chosenValues(cardField(form.values, block.key))
  const answer = block.mode === 'single' ? value : block.options.map(option => option.value)
    .filter(option => option === value ? !chosen.includes(option) : chosen.includes(option))
  return { ...form, values: { ...form.values, [block.key]: answer },
    ownAnswers: block.mode === 'single' ? { ...form.ownAnswers, [block.key]: '' } : form.ownAnswers }
}

export function typeCardAnswer(block: AgentCardChoiceBlock, form: CardForm, text: string): CardForm {
  const values = { ...form.values }
  if (block.mode === 'single' && text) delete values[block.key]
  return { ...form, values, ownAnswers: { ...form.ownAnswers, [block.key]: text } }
}

function inputAnswer(
  block: Extract<PresentedAgentCardBlock, { type: 'input' }>, value: CardAnswer,
): CardAnswer | undefined {
  if (block.input === 'number') {
    if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
    if (typeof value !== 'string' || !/^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/u.test(value.trim())) return undefined
    const number = Number(value.replace(',', '.'))
    return Number.isFinite(number) ? number : undefined
  }
  if (block.input === 'date') {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return undefined
    const date = new Date(value + 'T00:00:00Z')
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : undefined
  }
  if (block.input === 'checkbox') return typeof value === 'boolean' ? value : undefined
  if (block.input === 'select') return block.options?.some(option => option.value === value) ? value : undefined
  const limit = block.maxLength ?? AGENT_CARD_DEFAULT_INPUT_MAX_CHARS
  return typeof value === 'string' && value.length <= limit ? value : undefined
}

export function cardPressBody(card: AgentCardPresenter, action: CardAction, form: CardForm) {
  const body: AgentCardRespondBody = { actionKey: action.key }
  const missing: string[] = []
  const invalid: string[] = []
  if (action.submits) {
    body.values = Object.create(null) as NonNullable<AgentCardRespondBody['values']>
    body.ownAnswers = Object.create(null) as NonNullable<AgentCardRespondBody['ownAnswers']>
    body.secrets = Object.create(null) as NonNullable<AgentCardRespondBody['secrets']>
    for (const block of card.blocks) {
      if (!agentCardFieldIsVisible(block, form.values)) continue
      if (block.type === 'input') {
        const value = cardField(form.values, block.key)
        if (value !== undefined && value !== '') {
          const parsed = inputAnswer(block, value)
          if (parsed === undefined) invalid.push(block.key)
          else body.values[block.key] = parsed
        } else if (block.required) missing.push(block.key)
      } else if (block.type === 'secret') {
        const secret = cardField(form.secrets, block.key)
        if (secret?.trim()) body.secrets[block.key] = secret
        else missing.push(block.key)
      } else if (block.type === 'choice') {
        const values = chosenValues(cardField(form.values, block.key))
        const own = cardField(form.ownAnswers, block.key)?.trim()
        if (values.length) body.values[block.key] = block.mode === 'single' ? values[0] : [...values]
        if (own && block.allowOwnAnswer !== false) body.ownAnswers[block.key] = own
        if (!values.length && !body.ownAnswers[block.key]) missing.push(block.key)
      }
    }
  }
  const parsed = AgentCardRespondBodySchema.safeParse(body)
  return { body: parsed.success && missing.length === 0 && invalid.length === 0 ? parsed.data : undefined,
    missing, invalid }
}
