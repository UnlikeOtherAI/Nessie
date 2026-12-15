import { z } from 'zod'
import { IntegrationUiCardSchema, type IntegrationUiCard } from './integration-ui-card.js'

import { BASIC_CATALOG_ID } from './chat-catalog.js'
export { BASIC_CATALOG_ID } from './chat-catalog.js'
export const BASIC_CHAT_CAPABILITIES = {
  version: '1.0',
  supportedCatalogIds: [BASIC_CATALOG_ID],
  messages: ['createSurface'],
  components: ['Column', 'Row', 'Card', 'Text', 'Divider'],
  maxComponents: 64,
  maxSurfaces: 4,
} as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const id = z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,63}$/)
const ids = z.array(id).max(64)
const text = z.string().max(4000)
const binding = z.object({ '@path': z.string().regex(/^\/[A-Za-z_][A-Za-z_0-9]{0,63}$/) }).strict()
const basicNode = z.discriminatedUnion('component', [
  z.object({ id, component: z.literal('Column'), children: ids }).strict(),
  z.object({ id, component: z.literal('Row'), children: ids }).strict(),
  z.object({ id, component: z.literal('Card'), child: id }).strict(),
  z.object({ id, component: z.literal('Text'), text: z.union([text, binding]),
    variant: z.enum(['body', 'caption']).optional() }).strict(),
  z.object({ id, component: z.literal('Divider'), axis: z.enum(['horizontal', 'vertical']).optional() }).strict(),
])
export type BasicChatNode = z.infer<typeof basicNode>
const envelope = z.object({
  version: z.literal('1.0'),
  createSurface: z.object({
    catalogId: z.literal(BASIC_CATALOG_ID), surfaceId: z.string().min(1).max(160),
    sendDataModel: z.literal(false).optional(),
    components: z.array(basicNode).min(1).max(64),
    dataModel: z.record(id, text).optional(),
  }).strict(),
}).strict()
export type BasicChatSurface = z.infer<typeof envelope>

/** External results have a bounded, display-only catalog. Validating the
 * whole graph before rendering keeps a broken result from hiding its reply. */
export function readBasicChatSurface(raw: unknown): BasicChatSurface | undefined {
  if (!isRecord(raw) || !isRecord(raw.createSurface)) return
  const { components: input, dataModel: data } = raw.createSurface
  // Zod checks every array entry, even when .max() already failed.
  if (!Array.isArray(input) || input.length > BASIC_CHAT_CAPABILITIES.maxComponents) return
  if (input.some(node => isRecord(node) && Array.isArray(node.children) && node.children.length > 64)) return
  if (data !== undefined && (!isRecord(data) || Object.keys(data).length > 64
    || Object.hasOwn(data, '__proto__') || Object.hasOwn(data, 'constructor') || Object.hasOwn(data, 'prototype'))) return
  const parsed = envelope.safeParse(raw)
  if (!parsed.success) return
  const { components, dataModel } = parsed.data.createSurface
  const literalSize = components.reduce((size, node) =>
    size + (node.component === 'Text' && typeof node.text === 'string' ? node.text.length : 0), 0)
  if (Object.values(dataModel ?? {}).reduce((size, value) => size + value.length, literalSize) > 16_384) return
  const nodes = new Map(components.map(node => [node.id, node]))
  if (nodes.size !== components.length) return
  const pending = ['root']
  const seen = new Set<string>()
  while (pending.length) {
    const key = pending.pop()!
    const node = nodes.get(key)
    if (!node || seen.has(key)) return
    seen.add(key)
    if ('children' in node) pending.push(...node.children)
    else if (node.component === 'Card') pending.push(node.child)
    else if (node.component === 'Text' && typeof node.text !== 'string'
      && (!dataModel || !Object.hasOwn(dataModel, node.text['@path'].slice(1)))) return
  }
  return seen.size === nodes.size ? parsed.data : undefined
}

/** Retain only proven Basic display nodes when a newer widget prevents a
 * renderer from accepting the complete graph. Opaque leaves contribute no
 * display fields or data bindings. The ordinary renderer stays strict. */
const readBasicChatTextFallback = (raw: unknown): BasicChatSurface | undefined => {
  if (!isRecord(raw) || !isRecord(raw.createSurface)) return
  const { components, dataModel } = raw.createSurface
  if (raw.createSurface.catalogId !== BASIC_CATALOG_ID || !Array.isArray(components)
    || components.length > BASIC_CHAT_CAPABILITIES.maxComponents) return
  const bound: Record<string, string> = Object.create(null) as Record<string, string>
  let unsupported = false
  const nodes = components.map((node: unknown) => {
    if (!isRecord(node)) return node
    const component = id.safeParse(node.component).data
    if (component && !BASIC_CHAT_CAPABILITIES.components.some(name => name === component)) {
      unsupported = true
      return { id: node.id, component: 'Divider' }
    }
    if (node.component === 'Text' && isRecord(dataModel)) {
      const key = binding.safeParse(node.text).data?.['@path'].slice(1)
      if (key && Object.hasOwn(dataModel, key) && typeof dataModel[key] === 'string') bound[key] = dataModel[key]
    }
    return node
  })
  if (!unsupported) return
  return readBasicChatSurface({
    ...raw,
    createSurface: { ...raw.createSurface, components: nodes, dataModel: bound },
  })
}

export function readBasicChatTextFallbacks(metadata: unknown): BasicChatSurface[] {
  if (!isRecord(metadata) || !Array.isArray(metadata.uiCards)) return []
  const valid = new Map<string, BasicChatSurface>()
  for (const raw of metadata.uiCards.slice(0, 32)) {
    const surface = readBasicChatTextFallback(raw)
    if (surface && !valid.has(surface.createSurface.surfaceId)) valid.set(surface.createSurface.surfaceId, surface)
    if (valid.size >= BASIC_CHAT_CAPABILITIES.maxSurfaces) break
  }
  return [...valid.values()]
}

export type IntegrationChatResult = IntegrationUiCard | BasicChatSurface

/** Only explicit HTTPS URLs may leave a result. The two built-in handoffs
 * can additionally return to their channel through the local route opener. */
export function integrationActionHref(href: unknown, kind: IntegrationUiCard['kind']): string | undefined {
  if (typeof href !== 'string' || href.length > 2048 || /[\s\\]/u.test(href)
    || Array.from(href).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) return
  if ((kind === 'project_board' || kind === 'security_review') && /^\/channels\/[a-zA-Z0-9_-]+$/.test(href)) return href
  if (!/^https:\/\/[^/]/i.test(href)) return
  try {
    const url = new URL(href)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Invalid destination. Keep the label as text. */ }
}

export function readIntegrationUiCards(metadata: unknown): IntegrationChatResult[] {
  return inspectIntegrationUiCards(metadata).results
}

export function inspectIntegrationUiCards(metadata: unknown) {
  const results: IntegrationChatResult[] = []
  let unsupported = false
  if (!isRecord(metadata) || !Array.isArray(metadata.uiCards)) return { results, unsupported }
  const seen = new Set<string>()
  let examinedSurfaces = 0
  for (const raw of metadata.uiCards) {
    if (!isRecord(raw)) continue
    if ('version' in raw || 'createSurface' in raw) {
      if (++examinedSurfaces > 32 || seen.size >= BASIC_CHAT_CAPABILITIES.maxSurfaces) continue
      const surface = readBasicChatSurface(raw)
      if (!surface) { unsupported = true; continue }
      if (seen.has(surface.createSurface.surfaceId)) continue
      seen.add(surface.createSurface.surfaceId)
      results.push(surface)
      continue
    }
    if (raw.kind === 'deep_research') continue
    const parsed = IntegrationUiCardSchema.safeParse(Array.isArray(raw.actions)
      ? { ...raw, actions: raw.actions.filter(action =>
        !isRecord(action) || action.type !== 'open_deep_water_research_launcher') }
      : raw)
    if (!parsed.success) continue
    const card = parsed.data
    if (card.actions) {
      card.actions = card.actions.map(({ href, ...action }) => {
        const safeHref = integrationActionHref(href, card.kind)
        return safeHref ? { ...action, href: safeHref } : action
      })
    }
    results.push(card)
  }
  return { results, unsupported }
}
