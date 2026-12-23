import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useSetAgentMemberConversations } from '../../../../facades/agents/mutations'
import { useIsOrganizationAdmin } from '../../../../facades/auth/hooks'
import type { AgentRecord } from '../../../../lib/api-client'
import { Switch } from '../../../primitives/Switch'
import { FormError } from '../../../shared/FormActions'

/**
 * Whether the people of a shared agent's team may each chat with it one to
 * one (docs/standards/agent-member-conversations.md). An organisation owner or
 * admin switches it; anyone else reads how it stands.
 */
export const AgentMemberChatsSwitch = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agentPage')
  const isOrganizationAdmin = useIsOrganizationAdmin()
  const change = useSetAgentMemberConversations(agent.id)
  const [error, setError] = useState<string | null>(null)
  const allowed = agent.memberConversations === true
  const descriptionId = `agent-member-chats-${agent.id}`
  return (
    <div className="grid gap-2" data-testid="agent-member-chats">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-[color:var(--tx)]">{t('access.memberChats.label')}</p>
          <p className="text-xs text-[color:var(--tx3)]" id={descriptionId}>
            {isOrganizationAdmin ? t('access.memberChats.description')
              : allowed ? t('access.memberChats.readerOn') : t('access.memberChats.readerOff')}
          </p>
        </div>
        {isOrganizationAdmin ? (
          <Switch
            checked={allowed}
            describedBy={descriptionId}
            disabled={change.isPending}
            label={t('access.memberChats.label')}
            onChange={(next) => {
              setError(null)
              change.mutate(next, { onError: () => setError(t('access.memberChats.error')) })
            }}
          />
        ) : null}
      </div>
      <FormError>{error}</FormError>
    </div>
  )
}
