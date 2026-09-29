import type { McpClientManager, McpConnectionId, McpToolDescriptor } from '@nessie/mcp-client'
import { DEEP_CRM_TOOL_LIST_ETAG_META_KEY, withInstanceMcpConnection } from '@nessie/mcp-manage'
import {
  DEEP_CRM_GUIDE_TEXT_MAX_BYTES,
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
 * guides with DeepCRM's `crm_` names rewritten to the `mcp_crm_` names agents
 * call. Everything goes over one connection; a guide that cannot be read is
 * left out, and the projection keeps its stored copy.
 */

/** The resources that become guides; every tenant resource is reachable through a tool already. */
export const DEEP_CRM_GUIDE_RESOURCES = [
  { id: 'filtering', uri: 'crm://help/filtering' },
  { id: 'limits', uri: 'crm://help/limits' },
  { id: 'templates', uri: 'crm://templates' },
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

const TRUNCATED_MARKER = '\n\n[… truncated: DeepCRM\'s text is longer than Nessie keeps.]'
const encoder = new TextEncoder()

/** DeepCRM's names as the model calls them; `crm://` URIs are left alone. */
export const rewriteDeepCrmToolNames = (text: string): string =>
  text.replace(/\bcrm_[a-z_]+\b/gu, (name) => `mcp_${name}`)

/** At most 32 KiB of UTF-8, cut on a character boundary, with a marker line when cut. */
export const boundDeepCrmGuideText = (text: string): string => {
  if (encoder.encode(text).length <= DEEP_CRM_GUIDE_TEXT_MAX_BYTES) return text
  const budget = DEEP_CRM_GUIDE_TEXT_MAX_BYTES - encoder.encode(TRUNCATED_MARKER).length
  let kept = ''
  let bytes = 0
  for (const character of text) {
    const width = encoder.encode(character).length
    if (bytes + width > budget) break
    kept += character
    bytes += width
  }
  return `${kept}${TRUNCATED_MARKER}`
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null

const etagOf = (meta: Record<string, unknown> | undefined): string | null => {
  const etag = meta?.[DEEP_CRM_TOOL_LIST_ETAG_META_KEY]
  return typeof etag === 'string' && etag.length > 0 ? etag : null
}

const guide = (input: { id: string; title: string; text: string; etag: string | null }): DeepCrmGuideText => ({
  id: input.id,
  title: input.title.trim().slice(0, 200) || input.id,
  text: boundDeepCrmGuideText(rewriteDeepCrmToolNames(input.text)),
  etag: input.etag,
})

const readResourceGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
): Promise<DeepCrmGuideText[]> => {
  const options = { timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS }
  const listed = await manager.listResources(connectionId, options).catch(() => [])
  const titles = new Map(listed.flatMap((entry) => {
    const resource = record(entry)
    const title = resource?.title ?? resource?.name
    return typeof resource?.uri === 'string' && typeof title === 'string' ? [[resource.uri, title] as const] : []
  }))
  const guides: DeepCrmGuideText[] = []
  for (const resource of DEEP_CRM_GUIDE_RESOURCES) {
    const read = await manager.readResource(connectionId, resource.uri, options).catch(() => null)
    const text = read?.contents.flatMap((content) => typeof content.text === 'string' ? [content.text] : []).join('\n')
    if (!read || !text) continue
    const title = titles.get(resource.uri) ?? resource.uri
    guides.push(guide({ id: resource.id, title, text, etag: etagOf(read.meta) }))
  }
  return guides
}

/** `crm/qualify-lead` → `playbook-qualify-lead`. */
const playbookId = (promptName: string): string | null => {
  const slug = promptName.replace(/^crm\//u, '').toLowerCase().replace(/[^a-z0-9-]+/gu, '-').replace(/^-+|-+$/gu, '')
  return /^[a-z][a-z0-9-]{0,69}$/u.test(slug) ? `playbook-${slug}` : null
}

/** Each prompt read with its arguments as placeholders, so the guide is the playbook, not one run of it. */
const readPromptGuides = async (
  manager: McpClientManager,
  connectionId: McpConnectionId,
): Promise<DeepCrmGuideText[]> => {
  const options = { timeoutMs: DEEP_CRM_CALL_TIMEOUT_MS }
  const prompts = await manager.listPrompts(connectionId, options).catch(() => [])
  const guides: DeepCrmGuideText[] = []
  for (const entry of prompts) {
    const prompt = record(entry)
    const name = typeof prompt?.name === 'string' ? prompt.name : null
    const id = name ? playbookId(name) : null
    if (!name || !id) continue
    const args = Object.fromEntries((Array.isArray(prompt?.arguments) ? prompt.arguments : []).flatMap((argument) => {
      const argName = record(argument)?.name
      return typeof argName === 'string' ? [[argName, `<${argName}>`] as const] : []
    }))
    const read = await manager.getPrompt(connectionId, name, args, options).catch(() => null)
    const text = read?.messages.flatMap((message) => {
      const content = record(message.content)
      return content?.type === 'text' && typeof content.text === 'string' ? [content.text] : []
    }).join('\n\n')
    if (!read || !text) continue
    const title = typeof prompt?.description === 'string' ? prompt.description : read.description ?? name
    guides.push(guide({ id, title, text, etag: etagOf(read.meta) }))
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
        ...await readResourceGuides(manager, connectionId),
        ...await readPromptGuides(manager, connectionId),
      ],
    }
  })
