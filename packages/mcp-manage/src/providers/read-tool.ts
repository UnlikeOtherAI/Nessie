import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'
import type { McpToolDescriptor } from '@nessie/mcp-client'

/** Read manifests share the same effect and grant classification as Xero. */
export const readTool = (
  name: string, title: string, description: string,
  properties: Record<string, unknown> = {}, required: string[] = [],
): McpToolDescriptor => ({
  name, title, description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  meta: { [FIRST_PARTY_TOOL_EFFECT_META_KEY]: 'read' },
})
