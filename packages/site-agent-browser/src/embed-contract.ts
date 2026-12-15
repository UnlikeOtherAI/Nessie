import { readResourceControl, type ResourceControl } from './resource-contract.js'
import { isRecord } from './contract.js'
import { readChatControl, type ChatControl } from './chat-contract.js'
import { PAGE_TOOL_NAMES, type PageToolName } from './page-tools.js'
import { readSiteAgentClick } from './control-gestures.js'

export const SITE_AGENT_EMBED_PROTOCOL = 'nessie.embed.v1' as const
export const MAX_EMBED_BYTES = 96 * 1024
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isEmbedId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)
const keys = (value: Record<string, unknown>, allowed: string[]): boolean =>
  Object.keys(value).every((key) => allowed.includes(key))
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max
export const isEmbedLanguage = (value: unknown): value is string =>
  text(value, 35) && /^(?:[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)?$/.test(value)
const ref = (value: unknown): value is string => text(value, 80) && value.length > 0
const integer = (value: unknown, min: number, max: number): boolean =>
  Number.isSafeInteger(value) && Number(value) >= min && Number(value) <= max

export type EmbedPage = { instanceId: string; epoch: string; routeTemplate: string; title: string }
export type EmbedHello = {
  protocol: typeof SITE_AGENT_EMBED_PROTOCOL; type: 'connect'; installationId: string
  instanceId: string; channelId: string
}
export type EmbedReady = {
  protocol: typeof SITE_AGENT_EMBED_PROTOCOL; type: 'frame_ready'; installationId: string
}
type Header = {
  protocol: typeof SITE_AGENT_EMBED_PROTOCOL; channelId: string; instanceId: string; epoch: string; sequence: number
}
export type EmbedMessage = Header & (ChatControl | ResourceControl
  | { type: 'ready' | 'changed'; routeTemplate: string; title: string }
  | { type: 'language'; language: string }
  | { type: 'inspect'; requestId: string }
  | { type: 'execute'; requestId: string; name: PageToolName; args: Record<string, unknown> }
  | { type: 'cancel'; requestId: string }
  | { type: 'accepted' }
  | { type: 'suspended' | 'resumed' | 'dismiss' }
  | { type: 'result'; requestId: string; result: {
    status: 'observed' | 'dispatched' | 'failed' | 'outcome_unknown' | 'unsupported'; value?: unknown; error?: string
  } }
  | { type: 'closed' }
)

export const embedBytesFit = (value: unknown): boolean => {
  try { return new TextEncoder().encode(JSON.stringify(value)).length <= MAX_EMBED_BYTES } catch { return false }
}

export const readEmbedReady = (value: unknown): EmbedReady | null =>
  isRecord(value) && keys(value, ['protocol', 'type', 'installationId'])
    && value.protocol === SITE_AGENT_EMBED_PROTOCOL && value.type === 'frame_ready' && isEmbedId(value.installationId)
    ? value as EmbedReady : null

export const readEmbedHello = (value: unknown): EmbedHello | null =>
  isRecord(value) && keys(value, ['protocol', 'type', 'installationId', 'instanceId', 'channelId'])
    && value.protocol === SITE_AGENT_EMBED_PROTOCOL && value.type === 'connect'
    && isEmbedId(value.installationId) && isEmbedId(value.instanceId) && isEmbedId(value.channelId)
    ? value as EmbedHello : null

/** Structural tool grammar only. Neither side accepts selectors, scripts, credentials or arbitrary API methods. */
export const readEmbedAction = (
  name: unknown, args: unknown,
): { name: PageToolName; args: Record<string, unknown> } | null => {
  if (!PAGE_TOOL_NAMES.some((item) => item === name) || !isRecord(args)) return null
  let valid = false
  if (name === 'page_inspect') valid = keys(args, ['limit', 'selectRef', 'optionOffset'])
    && (args.limit === undefined || integer(args.limit, 1, 200))
    && (args.selectRef === undefined || ref(args.selectRef))
    && (args.optionOffset === undefined || (ref(args.selectRef) && integer(args.optionOffset, 0, 20000)))
  if (name === 'page_screenshot') valid = keys(args, [])
  if (name === 'page_click') valid = readSiteAgentClick(args) !== null
  if (name === 'page_fill') valid = keys(args, ['fields']) && Array.isArray(args.fields)
    && args.fields.length === 1 && args.fields.every((field) => isRecord(field)
      && keys(field, ['ref', 'value']) && ref(field.ref) && text(field.value, 4_000))
  if (name === 'page_blur') valid = keys(args, ['ref']) && ref(args.ref)
  if (name === 'page_select') valid = keys(args, ['ref', 'value']) && ref(args.ref) && text(args.value, 4_000)
  if (name === 'page_scroll') valid = keys(args, ['direction', 'amount'])
    && (args.direction === 'up' || args.direction === 'down')
    && (args.amount === undefined || integer(args.amount, 1, 2_000))
  if (name === 'help_show') valid = keys(args, ['mode'])
    && (args.mode === undefined || args.mode === 'help' || args.mode === 'chat')
  if (name === 'page_back') valid = keys(args, [])
  if (name === 'page_tool_execute') valid = keys(args, ['ref', 'capabilityFingerprint', 'arguments'])
    && ref(args.ref) && typeof args.capabilityFingerprint === 'string' && /^[a-f0-9]{64}$/.test(args.capabilityFingerprint)
    && isRecord(args.arguments) && new TextEncoder().encode(JSON.stringify(args.arguments)).length <= 16_000
  return valid && embedBytesFit(args) ? { name: name as PageToolName, args } : null
}

/** Unknown keys are refused, never copied into another message or a diagnostic. */
export const readEmbedMessage = (value: unknown): EmbedMessage | null => {
  if (!isRecord(value) || !embedBytesFit(value) || value.protocol !== SITE_AGENT_EMBED_PROTOCOL
    || !isEmbedId(value.channelId) || !isEmbedId(value.instanceId) || !isEmbedId(value.epoch)
    || !integer(value.sequence, 1, Number.MAX_SAFE_INTEGER)) return null
  const base = ['protocol', 'channelId', 'instanceId', 'epoch', 'sequence', 'type']
  if (['closed', 'accepted', 'suspended', 'resumed', 'dismiss'].includes(String(value.type))) {
    return keys(value, base) ? value as EmbedMessage : null
  }
  if (value.type === 'ready' || value.type === 'changed') return keys(value, [...base, 'routeTemplate', 'title'])
    && text(value.routeTemplate, 255) && value.routeTemplate.startsWith('/')
    && !/[?#\\]/.test(value.routeTemplate) && text(value.title, 200) ? value as EmbedMessage : null
  if (value.type === 'language') return keys(value, [...base, 'language'])
    && isEmbedLanguage(value.language)
    ? value as EmbedMessage : null
  const control = readChatControl(value, base) ?? readResourceControl(value, base)
  if (control) return value as EmbedMessage
  if (!isEmbedId(value.requestId)) return null
  if (value.type === 'inspect' || value.type === 'cancel') {
    return keys(value, [...base, 'requestId']) ? value as EmbedMessage : null
  }
  if (value.type === 'execute') return keys(value, [...base, 'requestId', 'name', 'args'])
    && readEmbedAction(value.name, value.args) ? value as EmbedMessage : null
  if (value.type === 'result') {
    const result = value.result
    return keys(value, [...base, 'requestId', 'result']) && isRecord(result)
      && keys(result, ['status', 'value', 'error'])
      && ['observed', 'dispatched', 'failed', 'outcome_unknown', 'unsupported'].includes(String(result.status))
      && (result.error === undefined || text(result.error, 80)) ? value as EmbedMessage : null
  }
  return null
}

export const exactEmbedOrigin = (value: string, local: boolean): string => {
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.origin !== value || url.username || url.password
    || (url.protocol !== 'https:' && !(local && loopback && url.protocol === 'http:'))) {
    throw new Error('invalid_origin')
  }
  return url.origin
}
