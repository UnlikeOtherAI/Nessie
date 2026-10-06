import type { AgentStoreNotPublishableReason, AgentStorePublishableAgent } from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { usePublishableAgents } from '../../../facades/agent-store/publish-hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { Notice } from '../../primitives/Notice'
import { Skeleton } from '../../primitives/Skeleton'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { Dialog } from '../../shared/Dialog'
import { EmptyState } from '../../shared/EmptyState'
import { Input } from '../../shared/FormControls'
import { Row, RowList } from '../../shared/RowList'
import { agentPublishHref } from './agent-store-view'

type PublishAgentPickerProps = {
  onClose: () => void
  open: boolean
}

/**
 * "Which agent?" — the agents this person may edit, so publishing can start
 * from the store as well as from an agent's own page. An agent that cannot be
 * published stays in the list, disabled, with the reason: hiding it would leave
 * its owner wondering where it went.
 */
export const PublishAgentPicker = ({ onClose, open }: PublishAgentPickerProps) => {
  const { t } = useTranslation('agentStore')
  const navigate = useNavigate()
  const { token } = useAuthSession()
  const [query, setQuery] = useState('')
  const { data, isError, isPending } = usePublishableAgents(open)
  const needle = query.trim().toLowerCase()
  const agents = useMemo(
    () => (data?.agents ?? []).filter((agent) =>
      needle.length === 0
      || agent.name.toLowerCase().includes(needle)
      || agent.role.toLowerCase().includes(needle)),
    [data, needle],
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

  return (
    <Dialog onClose={onClose} open={open} size="md" title={t('picker.title')}>
      <div className="grid gap-3" data-testid="publish-agent-picker">
        <Input
          aria-label={t('picker.search')}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('picker.search')}
          value={query}
        />
        {isPending ? (
          <Skeleton count={4} variant="list" />
        ) : isError ? (
          <Notice role="alert" tone="danger">{t('picker.loadError')}</Notice>
        ) : agents.length === 0 ? (
          <EmptyState>
            {needle.length > 0 ? t('picker.noMatch', { query: query.trim() }) : t('picker.empty')}
          </EmptyState>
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
