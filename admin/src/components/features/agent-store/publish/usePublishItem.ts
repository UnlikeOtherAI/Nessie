import type { AgentStoreVersionDetail, AgentStoreVersionItem } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useAgentStoreVersionActions,
  useAgentStoreVersionItem,
} from '../../../../facades/agent-store/publish-hooks'
import { useAutosave } from '../../../../hooks/useAutosave'
import { agentStoreErrorMessage } from '../agent-store-errors'
import { itemRevision, orderFindings, publishItemMark, removedTotal } from './publish-view'

export function usePublishItem(version: AgentStoreVersionDetail, item: AgentStoreVersionItem,
  onEditListing: () => void) {
  const { t } = useTranslation('agentStore')
  const detail = useAgentStoreVersionItem(version.id, item.id, itemRevision(item))
  const actions = useAgentStoreVersionActions(version.id)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restartOpen, setRestartOpen] = useState(false)
  const isListing = item.kind === 'listing'
  const mark = publishItemMark(item)
  const busy = actions.patchItem.isPending || actions.decideFinding.isPending
  const content = !detail.isPlaceholderData && detail.data?.id === item.id ? detail.data : undefined
  const text = content?.preparedText ?? ''
  const source = content?.sourceText ?? null
  const findings = orderFindings(content?.findings ?? [])
  const removed = removedTotal(item.removed)
  const fail = (cause: unknown) =>
    setError(agentStoreErrorMessage(cause, t, t('publish.saveError')))
  const patch = (change: Parameters<typeof actions.patchItem.mutate>[0]['patch'], after?: () => void) => {
    setError(null)
    actions.patchItem.mutate({ itemId: item.id, patch: change }, { onError: fail, onSuccess: after })
  }
  const [editError, setEditError] = useState<string | null>(null)
  const autosave = useAutosave<{ preparedText: string }>(
    (change) => actions.patchItem.mutateAsync({ itemId: item.id, patch: { preparedText: change.preparedText } }),
    (_change, cause) => setEditError(agentStoreErrorMessage(cause, t, t('publish.saveError'))),
  )
  const startEditing = () => {
    if (isListing) onEditListing()
    else setDraft(text)
  }

  return {
    t, detail, actions, draft, setDraft, error, setError, restartOpen, setRestartOpen, isListing, mark, busy,
    text, source, findings, removed, fail, patch, editError, setEditError, autosave, startEditing,
    content,
  }
}
