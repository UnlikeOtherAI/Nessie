import type { McpToolDescriptor } from '@nessie/mcp-client'
import {
  DeepCrmToolAccessSchema,
  DeepCrmToolClassSchema,
  DeepCrmToolGroupSchema,
  type DeepCrmToolClass,
} from '@nessie/schemas'

export { DeepCrmToolGroupSchema, type DeepCrmToolClass }

/** The `Tool._meta` key carrying a DeepCRM tool's group. */
export const DEEP_CRM_TOOL_GROUP_META_KEY = 'live.deepcrm/group'
/** The `Tool._meta` key carrying a DeepCRM tool's access class. */
export const DEEP_CRM_TOOL_ACCESS_META_KEY = 'live.deepcrm/access'
/** The `tools/list` result `_meta` key carrying DeepCRM's server build. */
export const DEEP_CRM_TOOL_LIST_ETAG_META_KEY = 'live.deepcrm/etag'

/** Where a projected row keeps its class, beside the descriptor annotations. */
export const DEEP_CRM_TOOL_CLASS_METADATA_KEY = 'deepCrm'

/**
 * The class DeepCRM put on a tool, read from its own `_meta` and nothing else —
 * never from its name (tool-categories.md). Fails closed: a missing or
 * unknown access class is `explicit`, so a tool DeepCRM forgot to classify
 * waits for a grant; a malformed group is no group, and a tool whose `_meta`
 * is malformed at all is explicit too.
 */
export const deepCrmToolClass = (
  descriptor: Pick<McpToolDescriptor, 'meta'>,
): DeepCrmToolClass => {
  const meta = descriptor.meta ?? {}
  const hasGroup = meta[DEEP_CRM_TOOL_GROUP_META_KEY] !== undefined
  const group = DeepCrmToolGroupSchema.safeParse(meta[DEEP_CRM_TOOL_GROUP_META_KEY])
  const access = DeepCrmToolAccessSchema.safeParse(meta[DEEP_CRM_TOOL_ACCESS_META_KEY])
  if (hasGroup && !group.success) return { group: null, access: 'explicit' }
  return {
    group: group.success ? group.data : null,
    access: access.success ? access.data : 'explicit',
  }
}

/**
 * The `classify` hook `projectMcpToolDescriptors` takes for a DeepCRM
 * instance: the access class decides allow-mode (explicit) or deny-mode
 * (standard), and the class itself is stored at `metadata.deepCrm`.
 */
export const classifyDeepCrmTool = (
  descriptor: McpToolDescriptor,
): { requiresExplicitGrant: boolean; metadata: Record<string, unknown> } => {
  const toolClass = deepCrmToolClass(descriptor)
  return {
    requiresExplicitGrant: toolClass.access === 'explicit',
    metadata: { [DEEP_CRM_TOOL_CLASS_METADATA_KEY]: toolClass },
  }
}

/**
 * The class a projected row was stored with. A row written before classes
 * were stored reads as its explicit-grant marker says, with no group.
 */
export const deepCrmToolClassFromMetadata = (metadata: unknown): DeepCrmToolClass => {
  const record = metadata && typeof metadata === 'object' && !Array.isArray(metadata)
    ? metadata as Record<string, unknown>
    : {}
  const stored = DeepCrmToolClassSchema.safeParse(record[DEEP_CRM_TOOL_CLASS_METADATA_KEY])
  if (stored.success) return stored.data
  return { group: null, access: record.requiresExplicitGrant === true ? 'explicit' : 'standard' }
}
