import type { McpClientManager, McpConnectionId, McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_TOOL_LIST_ETAG_META_KEY, withInstanceMcpConnection } from '@nessie/mcp-manage'
import {
  DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
  DeepCrmGuideTextSchema,
  type DeepCrmGuideText,
  type McpTransportConfig,
} from '@nessie/schemas'

import { DEEP_CRM_CALL_TIMEOUT_MS } from '../run/deepcrm-transport.js'

/**
 * What the six-hourly sweep reads from DeepCRM as the team's sync identity
 * (docs/plans/2026-09-28-deepcrm-agent-tools/tool-sync.md → "When Nessie picks
 * up a change"; identity-and-forwarding.md → "Guides"): `tools/list` with its
 * build etag, and — only when that etag moved — the static help resources,
 * the template registry and the three prompts, stored as `tool_catalog`
 * guides, the playbooks with DeepCRM's `crm_` names rewritten to the
 * `mcp_crm_` names agents call. Everything goes over one connection; a guide
 * that cannot be read is left out, and the projection keeps its stored copy.
 */

/**
 * DeepCRM's static help resources that become guides; every tenant resource
 * is reachable through a tool already. Ids, titles and the text rules below
 * match the API's sync (`api/src/services/deepcrm-sync.ts`), so a guide reads
 * the same whichever of the two last stored it.
 */
export const DEEP_CRM_GUIDE_RESOURCES = [
  { id: 'filtering', title: 'Filtering', uri: 'crm://help/filtering' },
  { id: 'limits', title: 'Limits', uri: 'crm://help/limits' },
  { id: 'templates', title: 'Templates', uri: 'crm://templates' },
] as const

export type DeepCrmProbeResult = {
  descriptors: McpToolDescriptor[]
  etag: string | null
  /** Null when the list's etag was the one already stored and nothing else was read. */
  guides: DeepCrmGuideText[] | null
}

export type DeepCrmProbe = (input: {
  transport: McpTransportConfig
  knownEtag: string | null
}) => Promise<DeepCrmProbeResult>

const TRUNCATION_MARKER = '\n[Truncated: DeepCRM\'s full text is longer than Nessie keeps.]'
const encoder = new TextEncoder()

/** The model calls `mcp_crm_*`; a playbook naming `crm_*` would send it looking for the wrong tool. */
export const rewriteDeepCrmToolNames = (text: string): string =>
  text.replace(/\bcrm_[a-z_]+\b/gu, (name) => `mcp_${name}`)

/** Guide text is kept to 32 KiB of UTF-8, cut on a character, with a marker line. */
export const truncateGuideText = (text: string): string => {
  if (encoder.encode(text).length <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES) return text
  const budget = DEEP_CRM_GUIDE_TEXT_MAX_BYTES - encoder.encode(TRUNCATION_MARKER).length
  let kept = ''
  let bytes = 0
  for (const character of text) {
    const width = encoder.encode(character).length
    if (bytes + width > budget) break
    kept += character
    bytes += width
  }
  return `${kept}${TRUNCATION_MARKER}`
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

const etagOf = (meta: Record<string, unknown> | undefined): string | null => {
  const etag = meta?.[DEEP_CRM_TOOL_LIST_ETAG_META_KEY]
  return typeof etag === 'string' && etag.length > 0 ? etag : null
}

const guide = (value: DeepCrmGuideText): DeepCrmGuideText | null => {
  const parsed = DeepCrmGuideTextSchema.safeParse({ ...value, text: truncateGuideText(value.text) })
  return parsed.success ? parsed.data : null
}

const options = { timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS }

const readHelpGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
): Promise<DeepCrmGuideText[]> => {
  const guides: DeepCrmGuideText[] = []
  for (const help of DEEP_CRM_GUIDE_RESOURCES) {
    const read = await manager.readResource(connectionId, help.uri, options).catch(() => null)
    const text = read?.contents.map((content) => content.text).filter((part) => typeof part === 'string').join('\n')
    const parsed = read && text ? guide({ id: help.id, title: help.title, text, etag: etagOf(read.meta) }) : null
    if (parsed) guides.push(parsed)
  }
  return guides
}

/** Each prompt read with its arguments named as placeholders: a playbook is a template, never one run of it. */
const readPlaybookGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
): Promise<DeepCrmGuideText[]> => {
  const prompts = await manager.listPrompts(connectionId, options).catch(() => [])
  const guides: DeepCrmGuideText[] = []
  for (const raw of prompts) {
    const prompt = record(raw)
    if (typeof prompt.name !== 'string') continue
    const slug = prompt.name.replace(/^crm\//u, '').toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
    const args = Object.fromEntries((Array.isArray(prompt.arguments) ? prompt.arguments : [])
      .map((argument) => record(argument).name)
      .filter((name): name is string => typeof name === 'string')
      .map((name) => [name, `<${name}>`]))
    const read = await manager.getPrompt(connectionId, prompt.name, args, options).catch(() => null)
    const body = read?.messages.map((message) => record(record(message).content).text)
      .filter((part): part is string => typeof part === 'string').join('\n\n')
    const text = [typeof prompt.description === 'string' ? prompt.description : null, body]
      .filter((part): part is string => Boolean(part)).join('\n\n')
    const title = typeof prompt.title === 'string' && prompt.title ? prompt.title : prompt.name
    const parsed = read && body ? guide({
      id: `playbook-${slug}`.slice(0, 80),
      title: title.slice(0, 200),
      text: rewriteDeepCrmToolNames(text),
      etag: etagOf(read.meta),
    }) : null
    if (parsed) guides.push(parsed)
  }
  return guides
}

export const probeDeepCrmTools: DeepCrmProbe = ({ transport, knownEtag }) =>
  withInstanceMcpConnection({ transport }, async (manager, connectionId) => {
    const list = await manager.listToolsWithMeta(connectionId, { timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS })
    const etag = etagOf(list.meta)
    if (etag !== null && etag === knownEtag) return { descriptors: list.tools, etag, guides: null }
    return {
      descriptors: list.tools,
      etag,
      guides: [
        ...await readHelpGuides(manager, connectionId),
        ...await readPlaybookGuides(manager, connectionId),
      ],
    }
  })
