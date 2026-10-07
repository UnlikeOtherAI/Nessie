import type { McpToolRegistryRecord } from '../../../facades/tool-grants/hooks'
import { ToolBadge } from '../../shared/ToolBadge'
import { ToolPermissionPill } from '../../shared/ToolPermissionPill'
import { ToolTransportPill } from '../../shared/ToolTransportPill'

/** The primary cell content for one shared DataTable row of tools. */
export const ToolListRow = ({ tool }: { tool: McpToolRegistryRecord }) => {
  return (
    <div className="min-w-0">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-sm font-medium text-[color:var(--tx)]">
          {tool.label}
        </span>
        {tool.source !== 'builtin' ? <ToolBadge label={tool.source} source={tool.source} /> : null}
        {tool.transport !== 'direct'
          && !(tool.source === 'executor' && tool.transport === 'executor')
          ? <ToolTransportPill transport={tool.transport} />
          : null}
        {tool.status !== 'active' ? <ToolPermissionPill status={tool.status} /> : null}
      </div>
      <div className="mt-0.5 flex min-w-0 items-baseline gap-2 text-xs text-[color:var(--tx3)]">
        <code className="flex-shrink-0">{tool.toolId}</code>
        {tool.description ? <span className="min-w-0 flex-1 truncate">{tool.description}</span> : null}
      </div>
    </div>
  )
}
