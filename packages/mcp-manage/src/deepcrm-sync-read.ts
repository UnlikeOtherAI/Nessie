import type { McpClientManager, McpConnectionId, McpToolDescriptor } from '@nessie/mcp-client'
import {
  DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
  DeepCrmGuideTextSchema,
  type DeepCrmGuideText,
} from '@nessie/schemas'

import { assertDeepCrmToolList } from './deepcrm-projection.js'
import { DEEP_CRM_TOOL_LIST_ETAG_META_KEY } from './deepcrm-tool-class.js'

/**
 * What a sync reads from DeepCRM over one connection it already holds
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md → "When Nessie picks
 * up a change"; identity-and-forwarding.md → "Guides"): `tools/list` with its
 * build etag and — only when that etag moved — the static help resources, the
 * template registry and the prompts, stored as `tool_catalog` guides with
 * DeepCRM's `crm_` names rewritten to the `mcp_crm_` names agents call.
 *
 * The one implementation the API (the authority save, Refresh, Sync as me)
 * and the worker's six-hourly sweep share: each side opens the connection
 * signed as its own person and hands it here, so a guide reads the same
 * whichever of them last stored it. A guide that cannot be read is left out,
 * and the projection keeps its stored copy. A list that would not project is
 * refused before any guide is read.
 */

/** DeepCRM's static help resources that become guides; every tenant resource is reachable through a tool. */
export const DEEP_CRM_GUIDE_RESOURCES = [
  { id: 'filtering', title: 'Filtering', uri: 'crm://help/filtering' },
  { id: 'limits', title: 'Limits', uri: 'crm://help/limits' },
  { id: 'templates', title: 'Templates', uri: 'crm://templates' },
] as const

/** The whole list, with the guides this read could get. */
export type DeepCrmFreshList = {
  unchanged: false
  toolListEtag: string | null
  descriptors: McpToolDescriptor[]
  guides: DeepCrmGuideText[]
}

/** DeepCRM answered with the etag already stored, and nothing else was read; or the whole list. */
export type DeepCrmToolsRead = { unchanged: true; toolListEtag: string } | DeepCrmFreshList

export type DeepCrmToolsReadOptions = {
  /** The stored projection's etag: an equal answer skips the guides and the projection. */
  knownEtag?: string | null
  listTimeoutMs: number
  guideTimeoutMs: number
}

const TRUNCATION_MARKER = '\n[Truncated: DeepCRM\'s full text is longer than Nessie keeps.]'
const encoder = new TextEncoder()

/** Guide text is kept to 32 KiB of UTF-8, cut on a character, with a marker line. */
export const truncateGuideText = (text: string): string => {
  if (encoder.encode(text).length <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES) return text
  const budget = DEEP_CRM_GUIDE_TEXT_MAX_BYTES - encoder.encode(TRUNCATION_MARKER).length
  let bytes = 0
  let end = 0
  for (const character of text) {
    const width = encoder.encode(character).length
    if (bytes + width > budget) break
    bytes += width
    end += character.length
  }
  return `${text.slice(0, end)}${TRUNCATION_MARKER}`
}

/** The model calls `mcp_crm_*`; a playbook naming `crm_*` would send it looking for the wrong tool. */
export const rewriteDeepCrmToolNames = (text: string): string =>
  text.replace(/\bcrm_[a-z_]+\b/gu, (name) => `mcp_${name}`)

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** DeepCRM's build etag on a list or a read, when it sent one. */
export const deepCrmEtagOf = (meta: Record<string, unknown> | undefined): string | null => {
  const etag = meta?.[DEEP_CRM_TOOL_LIST_ETAG_META_KEY]
  return typeof etag === 'string' && etag.length > 0 ? etag : null
}

const guide = (value: DeepCrmGuideText): DeepCrmGuideText | null => {
  const parsed = DeepCrmGuideTextSchema.safeParse({ ...value, text: truncateGuideText(value.text) })
  return parsed.success ? parsed.data : null
}

const readHelpGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
  timeoutMs: number,
): Promise<DeepCrmGuideText[]> => {
  const guides: DeepCrmGuideText[] = []
  for (const help of DEEP_CRM_GUIDE_RESOURCES) {
    const read = await manager.readResource(connectionId, help.uri, { timeoutMs }).catch(() => null)
    const text = read?.contents.map((content) => content.text).filter((part) => typeof part === 'string').join('\n')
    const parsed = read && text
      ? guide({ id: help.id, title: help.title, text, etag: deepCrmEtagOf(read.meta) })
      : null
    if (parsed) guides.push(parsed)
  }
  return guides
}

/** Each prompt read with its arguments named as placeholders: a playbook is a template, never one run of it. */
const readPlaybookGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
  timeoutMs: number,
): Promise<DeepCrmGuideText[]> => {
  const prompts: unknown[] = await manager.listPrompts(connectionId, { timeoutMs }).catch(() => [])
  const guides: DeepCrmGuideText[] = []
  for (const raw of prompts) {
    const prompt = record(raw)
    if (typeof prompt.name !== 'string') continue
    const slug = prompt.name.replace(/^crm\//u, '').toLowerCase()
      .replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
    const args = Object.fromEntries((Array.isArray(prompt.arguments) ? prompt.arguments : [])
      .map((argument) => record(argument).name)
      .filter((name): name is string => typeof name === 'string')
      .map((name) => [name, `<${name}>`]))
    const read = await manager.getPrompt(connectionId, prompt.name, args, { timeoutMs }).catch(() => null)
    const body = read?.messages.map((message) => record(record(message).content).text)
      .filter((part): part is string => typeof part === 'string').join('\n\n')
    const text = [typeof prompt.description === 'string' ? prompt.description : null, body]
      .filter((part): part is string => Boolean(part)).join('\n\n')
    const title = typeof prompt.title === 'string' && prompt.title ? prompt.title : prompt.name
    const parsed = read && body ? guide({
      id: `playbook-${slug}`.slice(0, 80),
      title: title.slice(0, 200),
      text: rewriteDeepCrmToolNames(text),
      etag: deepCrmEtagOf(read.meta),
    }) : null
    if (parsed) guides.push(parsed)
  }
  return guides
}

/**
 * Read DeepCRM's `tools/list` over the caller's connection and, when its etag
 * moved from `knownEtag`, the guides. A list that would not project throws
 * `DeepCrmProjectionError` (`DEEP_CRM_TOOL_LIST_MALFORMED`,
 * `DEEP_CRM_TOOL_NAME_TOO_LONG`) before any guide is read.
 */
export const readDeepCrmTools = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
  options: DeepCrmToolsReadOptions,
): Promise<DeepCrmToolsRead> => {
  const list = await manager.listToolsWithMeta(connectionId, { timeoutMs: options.listTimeoutMs })
  const toolListEtag = deepCrmEtagOf(list.meta)
  if (toolListEtag !== null && toolListEtag === options.knownEtag) return { unchanged: true, toolListEtag }
  assertDeepCrmToolList(list.tools)
  return {
    unchanged: false,
    toolListEtag,
    descriptors: list.tools,
    guides: [
      ...await readHelpGuides(manager, connectionId, options.guideTimeoutMs),
      ...await readPlaybookGuides(manager, connectionId, options.guideTimeoutMs),
    ],
  }
}
