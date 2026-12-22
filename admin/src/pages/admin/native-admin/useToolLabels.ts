import { useTranslation } from 'react-i18next'
import type { McpToolRegistryRecord } from '../../../facades/tool-grants/hooks'

export function useToolLabels() {
  const { t } = useTranslation('workflowTools')
  return (tool: McpToolRegistryRecord) => {
    const source = tool.source === 'mcp-remote' ? 'mcp'
      : tool.source === 'interactive-session' ? 'session' : tool.source
    return [
      t(`badge.source.${source}`), t(`transport.${tool.transport}`),
      t(`status.${tool.status === 'pending_review' ? 'pendingReview' : tool.status}`),
    ].join(' · ')
  }
}
