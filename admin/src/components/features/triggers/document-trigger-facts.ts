import { DocumentChangedStoredConfigSchema } from '@nessie/schemas'

import { useKnowledgePages, useKnowledgeSpace } from '../../../facades/knowledge/hooks'
import type { AgentTriggerRecord } from '../../../lib/api-client'
import type { KeyValueItem } from '../../shared/KeyValueList'
import { documentKindsWord, formatQuietWindow } from './document-trigger-presentation'
import { triggerText } from '../../../lib/trigger-text'

/**
 * A document trigger's facts on its own page, named: which space, which
 * folder and pages, which labels, and what wakes the agent. The stored config
 * holds ids (the server resolved them), so the names come from the space's
 * own reads — which answer only a viewer who may read the space, and say so
 * otherwise rather than printing an id.
 */
export const useDocumentTriggerFacts = (trigger: AgentTriggerRecord): KeyValueItem[] => {
  const isDocument = trigger.type === 'document_changed'
  const parsed = isDocument ? DocumentChangedStoredConfigSchema.safeParse(trigger.config) : null
  const config = parsed?.success ? parsed.data : null
  const spaceQuery = useKnowledgeSpace(config?.spaceId)
  const namesPages = Boolean(config?.folderPageId || config?.pageIds)
  const pagesQuery = useKnowledgePages(namesPages ? config?.spaceId : undefined)
  if (!isDocument) return []
  if (!config) return [{ label: triggerText('document.facts.watches'), value: triggerText('document.facts.configNeedsAttention') }]

  const unreadable = spaceQuery.isError || pagesQuery.isError
  const title = (id: string): string => {
    const page = pagesQuery.data?.find((candidate) => candidate.id === id)
    if (page) return page.title
    return unreadable ? triggerText('document.facts.unreadablePage') : pagesQuery.isLoading ? '…' : triggerText('document.facts.removedPage')
  }
  const kinds = documentKindsWord(config.kinds)
  return [
    { label: triggerText('document.space'), value: spaceQuery.data?.name ?? (spaceQuery.isError ? triggerText('document.facts.unreadableSpace') : '…') },
    ...(config.folderPageId ? [{ label: triggerText('document.folder'), value: title(config.folderPageId) }] : []),
    ...(config.pageIds ? [{ label: triggerText('document.pages'), value: config.pageIds.map(title).join(', ') }] : []),
    ...(config.labels ? [{ label: triggerText('document.labels'), value: triggerText('document.facts.labelFilter', { labels: config.labels.join(', ') }) }] : []),
    { label: triggerText('document.facts.watches'), value: triggerText('document.facts.watchSummary', { kinds }) },
    {
      label: triggerText('document.facts.wakesAgent'),
      value: triggerText('document.facts.wakeSummary', {
        window: formatQuietWindow(config.quietSeconds),
        action: triggerText(`document.action.${config.fireOn}`),
      }),
    },
    {
      label: triggerText('document.facts.agentEdits'),
      value: config.includeAgentEdits
        ? triggerText('document.facts.otherAgentEdits')
        : triggerText('document.facts.peopleEdits'),
    },
  ]
}
