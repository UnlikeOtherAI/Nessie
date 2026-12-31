import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useState } from 'react'
import { useTeamSectionAccess } from '../../../../providers/useTeamSectionAccess'
import { DetailsAgents } from '../details/DetailsAgents'
import { DetailsRosterFrame } from '../details/DetailsRosterFrame'

import { useTranslation } from 'react-i18next'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../../lib/api-client'
export const ChannelAgentsPanel = ({
  activeChannel,
  agents,
  boundAgents,
  currentUserId,
  isPersonalAssistantConversation,
  personalAssistantPresences,
  onCreateAgent,
}: {
  activeChannel: ChannelRecord | null
  agents: AgentRecord[]
  boundAgents: AgentRecord[]
  currentUserId: string
  isPersonalAssistantConversation: boolean
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
  onCreateAgent: () => void
}) => {
  const { t } = useTranslation('channels')
  const [search, setSearch] = useState('')
  const canView = useTeamSectionAccess('admin')
  if (!activeChannel) return null
  return (
    <div className="grid gap-4 px-[var(--page-gutter)] py-4" data-testid="channel-agents-panel">
      <DetailsRosterFrame search={search} onSearchChange={setSearch}
        searchLabel={t('overhaul.searchAgents')} searchPlaceholder={t('overhaul.searchAgents')}>
        <DetailsAgents
          agents={agents}
          boundAgents={boundAgents}
          channel={activeChannel}
          currentUserId={currentUserId}
          isPersonalAssistantConversation={isPersonalAssistantConversation}
          personalAssistantPresences={personalAssistantPresences}
          search={search}
        />
      </DetailsRosterFrame>
      {canView ? <ChannelActionButton className="admin-button admin-button-secondary justify-self-start"
        onClick={onCreateAgent} type="button">{t('agentsPanel.create')}</ChannelActionButton> : null}
    </div>
  )
}
