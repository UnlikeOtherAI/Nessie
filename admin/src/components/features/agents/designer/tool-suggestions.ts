import { advertisingOperation } from '@nessie/schemas'

import {
  completeToolSelection,
  isIncludedWithTicketAccess,
  isToolEnabled,
  type DesignerToolOption,
} from '../../../../facades/designer/tool-catalog'

type ToolState = Record<string, boolean>

/** Only ordinary tools the person can see here. The advertising recruit has its own operation grants. */
export const designerReviewTools = (options: DesignerToolOption[]) => options.filter(tool =>
  !tool.protectedExplicit && tool.deepCrm?.access !== 'explicit' && !advertisingOperation(tool.key))

/** Resolve a whole call before showing Apply. An empty selection deliberately proposes turning everything off. */
export const toolSuggestion = (
  name: string, args: Record<string, unknown>, options: DesignerToolOption[],
): ToolState | null => {
  if (name === 'set_tool_selection') {
    if (!Array.isArray(args.toolIds) || !args.toolIds.every(id => typeof id === 'string')) return null
    return completeToolSelection({}, options, args.toolIds)
  }
  const rows = name === 'toggle_tool' ? [args] : name === 'batch_toggle_tools' ? args.tools : null
  if (!Array.isArray(rows)) return null
  const known = new Set(options.map(tool => tool.key))
  const changes = new Map<string, boolean>()
  for (const row of rows) {
    if (!row || typeof row.toolId !== 'string' || typeof row.enabled !== 'boolean') return null
    if (!known.has(row.toolId)) return null
    changes.set(row.toolId, row.enabled)
  }
  return Object.fromEntries(changes)
}

/** Recheck the current catalogue on re-entry and before Apply. Never count or save an invisible grant. */
export const reviewToolChanges = (options: DesignerToolOption[], current: ToolState, suggested: ToolState) =>
  Object.fromEntries(options.flatMap(tool => {
    const enabled = suggested[tool.key]
    return typeof enabled === 'boolean' && !tool.locked && !isIncludedWithTicketAccess(tool, current)
      && enabled !== isToolEnabled(tool, current) ? [[tool.key, enabled] as const] : []
  }))
