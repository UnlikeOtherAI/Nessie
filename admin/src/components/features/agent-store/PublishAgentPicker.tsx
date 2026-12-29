import { useOpenRoute } from '../../../navigation/useOpenRoute'
import type { AgentStoreNotPublishableReason, AgentStorePublishableAgent } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { usePublishableAgents } from '../../../facades/agent-store/publish-hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Skeleton } from '../../primitives/Skeleton'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { Dialog } from '../../shared/Dialog'
import { EmptyState } from '../../shared/EmptyState'
import { Input } from '../../shared/FormControls'
import { Row, RowList } from '../../shared/RowList'
import { CatalogueReadError } from '../apps/CatalogueChrome'
import { agentPublishHref } from './agent-store-view'

type PublishAgentPickerProps = {
  onClose: () => void
  open: boolean
}

/**
 * "Which agent?" — the agents this person may edit, so publishing can start
 * from the store as well as from an agent's own page. An agent of theirs that
 * cannot be published stays in the list, disabled, with the reason: hiding it
 * would leave its owner wondering where it went. With no agent of their own
 * the dialog says so and offers to create one.
 */
export const PublishAgentPicker = ({ onClose, open }: PublishAgentPickerProps) => {
  const { t } = useTranslation('agentStore')
  const { t: agentsT } = useTranslation('agents')
  const navigate = useOpenRoute()
  const { token } = useAuthSession()
  const [query, setQuery] = useState('')
  const { list, own, agents, stateLine, needle } = usePublishChoices(open, query)
  return (
    <Dialog onClose={onClose} open={open} size="md" title={t('picker.title')}>
      <div className="grid gap-3" data-testid="publish-agent-picker">
        {own.length > 0 ? (
          <Input
            aria-label={t('picker.search')}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('picker.search')}
            value={query}
          />
        ) : null}
        {list.isPending ? (
          <Skeleton count={4} variant="list" />
        ) : list.isError ? (
          <CatalogueReadError label={t('picker.loadError')} onRetry={() => void list.refetch()} />
        ) : agents.length === 0 ? (
          needle.length > 0 ? (
            <EmptyState>{t('picker.noMatch', { query: query.trim() })}</EmptyState>
          ) : (
            <EmptyState
              action={(
                <button
                  className="admin-button admin-button-primary"
                  data-testid="publish-agent-picker-new"
                  onClick={() => { onClose(); void navigate('/admin/agents/new') }}
                  type="button"
                >
                  {agentsT('list.newAgent')}
                </button>
              )}
              title={t('picker.emptyTitle')}
            >
              {t('picker.empty')}
            </EmptyState>
          )
        ) : (
          <RowList label={t('picker.title')}>
            {agents.map((agent) => (
              <Row
                data={{ 'data-testid': `publish-agent-picker-row-${agent.agentId}` }}
                disabled={!agent.publishable}
                key={agent.agentId}
                leading={<AgentAvatar agentId={agent.agentId} size="sm" token={token} />}
                onClick={agent.publishable ? () => {
                  onClose()
                  void navigate(agentPublishHref(agent.agentId))
                } : undefined}
                subtitle={stateLine(agent)}
                title={agent.name}
              />
            ))}
          </RowList>
        )}
      </div>
    </Dialog>
  )
}

export function usePublishChoices(open: boolean, query: string) {
  const { t } = useTranslation('agentStore')
  const list = usePublishableAgents(open)
  const { data } = list
  const needle = query.trim().toLowerCase()
  // A built-in agent is nobody's to publish, so it is not offered here at all;
  // the store lists those itself. Every other agent stays, with its reason.
  const own = useMemo(
    () => (data?.agents ?? []).filter((agent) => agent.notPublishableReason !== 'built_in'),
    [data],
  )
  const agents = useMemo(
    () => own.filter((agent) =>
      needle.length === 0
      || agent.name.toLowerCase().includes(needle)
      || agent.role.toLowerCase().includes(needle)),
    [own, needle],
  )
  const reasonLabel: Record<AgentStoreNotPublishableReason, string> = {
    built_in: t('doorway.notPublishableBuiltIn'),
    external_product: t('doorway.notPublishableExternal'),
    helper: t('doorway.notPublishableHelper'),
    local_model: t('doorway.notPublishableLocal'),
    not_yours_to_edit: t('doorway.notPublishableNotYours'),
  }
  const stateLine = (agent: AgentStorePublishableAgent): string => {
    if (!agent.publishable && agent.notPublishableReason) return reasonLabel[agent.notPublishableReason]
    if (agent.openVersionStatus === 'in_review') return t('mine.stateInReview')
    if (agent.openVersionStatus) return t('mine.stateDraft')
    if (agent.listingStatus === 'listed') {
      if (agent.listingAudience === 'global') return t('mine.stateListedGlobal')
      return agent.listingAudience === 'organization'
        ? t('mine.stateListedOrganization')
        : t('mine.stateListedTeam')
    }
    return agent.role
  }

  return { own, agents, stateLine, needle, list }
}
