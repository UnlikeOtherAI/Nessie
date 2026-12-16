import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

type Tool = { builtin?: boolean; id: string; toolId?: string; label: string; description: string }

// Both catalogue endpoints describe builtins, one by id and the other by
// toolId. Translate the presentation without changing policy keys or cached data.
export const useTicketToolCopy = <T extends Tool>() => {
  const { t } = useTranslation('workflowTools')
  return useCallback((tools: T[]) => tools.map(tool => {
    if (!tool.builtin) return tool
    switch (tool.toolId ?? tool.id) {
      case 'clients_support_report':
        return { ...tool, label: t('tickets.support'), description: t('tickets.supportDescription') }
      case 'ticket_search':
        return { ...tool, label: t('tickets.search'), description: t('tickets.searchDescription') }
      case 'ticket_document_link_add':
        return { ...tool, label: t('tickets.link'), description: t('tickets.linkDescription') }
      default:
        return tool
    }
  }), [t])
}
