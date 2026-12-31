import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useLocation } from 'react-router-dom'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'

import { useBindAgent, useCloneAgent, useUnbindAgent } from '../../../../facades/agents/hooks'
import { agentBindingRefusalKey } from '../../../../facades/agents/binding-refusal'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type {
  AgentRecord,
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
} from '../../../../lib/api-client'
import { AvailableAgentRow, CurrentAgentRow } from '../../../shared/channel-members/MemberAgentRow'
import { sectionHeadingClass } from '../../../shared/channel-members/styles'
import { ChannelPersonalAssistantPresences } from '../panels/ChannelPersonalAssistantPresences'
import { AgentDocumentsLink } from '../panels/AgentDocumentsLink'
import { useTeamSectionAccess } from '../../../../providers/useTeamSectionAccess'
import { DetailsRosterFrame } from './DetailsRosterFrame'
import { isRoom } from './details-sections'
import { FormError } from '../../../shared/FormActions'
import { Button } from '../../../primitives/Button'

const matches = (agent: AgentRecord, query: string): boolean => {
  const needle = query.trim().toLocaleLowerCase()
  return !needle || `${agent.name} ${agent.role}`.toLocaleLowerCase().includes(needle)
}

type DetailsAgentsProps = {
  /** Every agent that may be placed in a channel, global ones included. */
  agents: AgentRecord[]
  hasMatchingPeople?: boolean
  search: string
  isPersonalAssistantConversation?: boolean
  boundAgents: AgentRecord[]
  channel: ChannelRecord
  currentUserId: string
  personalAssistantPresences: PersonalAssistantPresenceParticipant[]
}

/** One agent group for the Members roster and the Agents shortcut. Only a room can change bindings. */
export const DetailsAgents = ({
  agents,
  hasMatchingPeople = false,
  search,
  isPersonalAssistantConversation = false,
  boundAgents,
  channel,
  currentUserId,
  personalAssistantPresences,
}: DetailsAgentsProps) => {
  const { t } = useTranslation('channels')
  const navigate = useOpenRoute()
  const location = useLocation()
  const bindAgent = useBindAgent()
  const unbindAgent = useUnbindAgent()
  const cloneAgent = useCloneAgent()
  const [adding, setAdding] = useState(false)
  const [candidate, setCandidate] = useState('')
  const canView = useTeamSectionAccess('admin')
  const room = isRoom(channel)
  const canPlace = room && channel.viewerCanManageAgents
  const boundIds = useMemo(() => new Set(boundAgents.map((agent) => agent.id)), [boundAgents])
  const placed = boundAgents.filter((agent) => matches(agent, search))
  const choices = canPlace && !channel.adminOnlyPosting ? agents.filter((agent) =>
    !boundIds.has(agent.id) && agent.visibility !== 'private' && agent.agentKind !== 'personal_assistant'
    && !(agent.systemManaged && agent.surfacePolicy === 'dm_only'),
  ) : []
  const available = choices.filter((agent) => matches(agent, candidate))
  const searching = search.trim().length > 0
  const shownPresences = personalAssistantPresences.filter((presence) => !searching
    || (presence.displayName || t('members.personalAssistant')).toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const noMatches = searching && !hasMatchingPeople && !placed.length && !shownPresences.length
  const offerAdd = !searching && choices.length > 0
  const refusal = bindAgent.error ?? unbindAgent.error ?? cloneAgent.error
  const refusalKey = agentBindingRefusalKey(refusal)

  return (
    <div className="grid min-w-0 grid-cols-1 gap-3">
      <FormError>{refusalKey ? t(refusalKey) : refusal ? formErrorMessage(refusal, t('overhaul.agentChangeFailed')) : null}</FormError>
      {noMatches ? (
        <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">{t('overhaul.noPeopleMatch')}</p>
      ) : null}
      {placed.length > 0 || (room && !searching) ? <div className="grid min-w-0 grid-cols-1 gap-0.5">
        <div className="flex items-center justify-between gap-2">
          <div className={sectionHeadingClass}>{t('overhaul.section.agents')}</div>
          {offerAdd ? (
            <Button compact variant="secondary" aria-expanded={adding} onClick={() => {
              setCandidate('')
              setAdding(current => !current)
            }}>
              {t('overhaul.addToChannel')}
            </Button>
          ) : null}
        </div>
        {placed.map((agent) => (
          <div key={agent.id} data-testid="channel-agent-row" className="grid min-w-0">
            <CurrentAgentRow
              agent={agent}
              channelId={channel.id}
              clonePending={cloneAgent.isPending}
              onClone={canView && room ? (agentId) => cloneAgent.mutate(agentId) : undefined}
              onUnbind={canPlace ? (agentId, channelId) => unbindAgent.mutate({ agentId, channelId }) : undefined}
              onView={canView ? (agentId) => void navigate(`/admin/agents/${agentId}`, {
                state: { interfaceChatOriginKey: location.key },
              }) : undefined}
              unbindPending={unbindAgent.isPending}
            />
            <div className="ml-14 flex min-w-0 flex-wrap items-center gap-x-4">
              {canView && !agent.systemManaged ? (
                <ChannelActionButton className="min-h-11 text-sm text-[color:var(--lnk)] hover:underline" type="button" onClick={() => void navigate(
                  `/admin/agents/${agent.id}?tab=activity`,
                  { state: { fromChannelActivity: true, interfaceChatOriginKey: location.key } },
                )}>{t('agentInfo.openActivity')}</ChannelActionButton>
              ) : null}
              <AgentDocumentsLink agent={agent} />
            </div>
          </div>
        ))}
        {placed.length === 0 ? (
          <p className="px-3 py-3 text-sm text-[color:var(--tx3)]">
            {t('overhaul.noAgentsYet')}
          </p>
        ) : null}
      </div> : null}

      {offerAdd && adding ? (
        <DetailsRosterFrame search={candidate} onSearchChange={setCandidate}
          searchLabel={t('overhaul.searchAgents')} searchPlaceholder={t('overhaul.searchAgents')}>
          {available.length === 0 ? <p className="text-sm text-[color:var(--tx3)]">{t('overhaul.noMatchingAgent')}</p> : null}
          {available.map((agent) => (
            <AvailableAgentRow
              agent={agent}
              bindPending={bindAgent.isPending}
              canBind={canPlace}
              channelId={channel.id}
              clonePending={cloneAgent.isPending}
              key={agent.id}
              onBind={(agentId, channelId) => bindAgent.mutate({ agentId, channelId }, {
                onSuccess: () => setAdding(false),
              })}
              onClone={canView ? (agentId) => cloneAgent.mutate(agentId) : undefined}
            />
          ))}
        </DetailsRosterFrame>
      ) : null}

      <ChannelPersonalAssistantPresences
        activeChannel={channel}
        currentUserId={currentUserId}
        isPersonalAssistantConversation={isPersonalAssistantConversation}
        searching={searching}
        presences={shownPresences}
      />
    </div>
  )
}
