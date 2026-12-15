import {
  ApprovalGateMetadataSchema,
  ChatCardTextPresentationSchema,
  readBasicChatTextFallbacks,
  readChatComponents,
  readIntegrationUiCards,
  readWebSearchCard,
  redactDetectedSecrets,
  type BasicChatSurface,
  type IntegrationChatResult,
} from '@nessie/schemas'

import type { ThreadMessageRecord } from '../contracts/messaging.js'

const MAX_SOURCE_BYTES = 6_000
const SENSITIVE_LABEL = /\b(?:password|passphrase|secret|api[ _-]?key|private[ _-]?key|access[ _-]?token)\b/iu

type CardFact = Record<string, string | number | boolean | undefined>
type DisplayField = { label: string; value: string | number | boolean }

const clean = (value: unknown, limit = 500): string | undefined => {
  if (typeof value !== 'string' || !value.trim()) return
  // Drop destinations, including signed and authenticated links from prose.
  const visible = value.slice(0, 16_384).replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"']+/giu, '[link]')
  return redactDetectedSecrets(visible).replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, limit) || undefined
}

const basicText = ({ createSurface }: BasicChatSurface): CardFact[] => {
  const { components, dataModel } = createSurface
  const nodes = new Map(components.map(node => [node.id, node]))
  const pending = ['root']
  const facts: CardFact[] = []
  while (pending.length && facts.length < 12) {
    const node = nodes.get(pending.pop()!)
    if (!node) continue
    if ('children' in node) pending.push(...[...node.children].reverse())
    else if (node.component === 'Card') pending.push(node.child)
    else if (node.component === 'Text') {
      const text = clean(typeof node.text === 'string' ? node.text : dataModel?.[node.text['@path'].slice(1)])
      if (text) facts.push({ kind: 'display text', text })
    }
  }
  return facts
}

const displayFields = (fields: readonly DisplayField[]): CardFact[] => fields.slice(0, 8)
  .filter(({ label }) => !SENSITIVE_LABEL.test(label))
  .map(({ label, value }) => ({
    kind: 'display field', label: clean(label, 140), value: typeof value === 'string' ? clean(value) : value,
  }))

const integrationFacts = (result: IntegrationChatResult): CardFact[] => {
  if ('createSurface' in result) return basicText(result)
  return [
    { kind: 'integration result', title: clean(result.title), status: result.status, summary: clean(result.summary) },
    ...displayFields(result.fields ?? []),
  ]
}

const ruleReceipt = (card: unknown): CardFact[] => {
  if (typeof card !== 'object' || card === null || !('headline' in card)) return []
  // The headline is the receipt shown in the transcript. Rule configuration
  // and the optional audience/details stay out of a secondary presentation.
  const headline = clean(card.headline)
  return headline ? [{ kind: 'rule receipt', headline }] : []
}

/** The message is already viewer-projected. References still have their own
 * authorization and can carry hidden IDs or data, so no pointer gets hydrated
 * here. The card kinds are only used to describe the visible message. */
export const cardTextSource = (message: ThreadMessageRecord, approvalStatus?: string): string | null => {
  if (message.role !== 'assistant' || message.restricted || message.deletedAt) return null
  const { chatSurface, id, threadId, metadata } = message
  const graph = chatSurface?.createSurface
  if (graph?.surfaceId !== `message/${id}`
    || graph.dataModel.source.threadId !== threadId || graph.dataModel.source.messageId !== id) return null
  // A newer graph can carry an unknown component while the ordinary
  // transcript prose remains readable. Never inspect opaque component data.
  const components = readChatComponents(chatSurface, id, threadId) ?? []
  const presentation = ChatCardTextPresentationSchema.safeParse(metadata?.cardTextPresentation).data
  const facts: CardFact[] = []
  if (components.includes('Approval')) {
    const approval = ApprovalGateMetadataSchema.safeParse(metadata?.approvalGate).data
    if (approval) {
      facts.push(approvalStatus
        ? { kind: 'approval', status: approvalStatus, pending: approvalStatus === 'pending' }
        : { kind: 'approval', statusWhenPosted: approval.status, currentStatus: 'unavailable' })
    }
  }
  const text = clean(message.content, 1_200)
  if (text) facts.push({ kind: 'chat text accompanying the card', text })
  if (components.includes('RuleReceipt')) facts.push(...ruleReceipt(metadata?.card))
  for (const card of presentation?.cards ?? []) {
    facts.push({ kind: 'card', title: clean(card.title) })
    facts.push(...(card.lines ?? []).map(line => ({ kind: 'display text', text: clean(line) })))
    facts.push(...displayFields(card.fields ?? []))
  }
  if (components.includes('SearchResults')) {
    const search = readWebSearchCard(metadata)
    if (search) facts.push(
      { kind: 'search', query: clean(search.query), answer: clean(search.answer, 800) },
      ...search.results.slice(0, 5).map(result => ({
        kind: 'search result', title: clean(result.title), snippet: clean(result.snippet),
        source: clean(result.source, 120), date: clean(result.date, 60),
      })),
    )
  }
  if (components.includes('IntegrationResults')) {
    facts.push(...readIntegrationUiCards(metadata).slice(0, 4).flatMap(integrationFacts))
    facts.push(...readBasicChatTextFallbacks(metadata).flatMap(basicText))
  }
  if (!facts.length) return null

  const visible: CardFact[] = []
  for (const fact of facts) {
    if (Buffer.byteLength(JSON.stringify([...visible, fact])) > MAX_SOURCE_BYTES) break
    visible.push(fact)
  }
  return JSON.stringify({ components, facts: visible })
}
