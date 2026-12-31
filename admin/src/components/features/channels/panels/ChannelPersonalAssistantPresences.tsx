import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useTranslation } from 'react-i18next'
import type { ChannelRecord, PersonalAssistantPresenceParticipant } from '../../../../lib/api-client'
import {
  useAddPersonalAssistantPresence,
  useRemovePersonalAssistantPresence,
} from '../../../../facades/personal-assistant/hooks'
import { sectionHeadingClass } from '../../../shared/channel-members/styles'
import { CurrentPersonalAssistantRow } from '../../../shared/channel-members/MemberAgentRow'

/**
 * Colleagues' assistants standing in this conversation, plus the control to
 * add or remove your own. Members and the Agents shortcut share this list.
 */
export const ChannelPersonalAssistantPresences = ({
  activeChannel,
  currentUserId,
  isPersonalAssistantConversation,
  presences,
  searching = false,
}: {
  activeChannel: ChannelRecord | null
  currentUserId: string
  isPersonalAssistantConversation: boolean
  presences: PersonalAssistantPresenceParticipant[]
  searching?: boolean
}) => {
  const { t } = useTranslation('channels')
  const addPersonalAssistant = useAddPersonalAssistantPresence()
  const removePersonalAssistant = useRemovePersonalAssistantPresence()
  // `POST /api/v1/messaging/channels/:id/personal-assistant` resolves the channel through
  // `getChannelIfMember`, so somebody reading a room they have not joined is
  // answered 404: the offer is made to members only (a direct message's
  // participants always are). This is the membership the room already
  // reports, not a second reading of an authority rule.
  const viewerIsMember = activeChannel?.type === 'dm' || activeChannel?.viewerIsMember === true
  const canManage = Boolean(
    activeChannel
      && !activeChannel.dashboardId
      && !activeChannel.systemChannelType
      && !isPersonalAssistantConversation
      && viewerIsMember,
  )
  const hasMine = presences.some((presence) => presence.principalUserId === currentUserId)

  if (presences.length === 0 && (!canManage || searching)) return null

  return (
    <section className="grid min-w-0 grid-cols-1 gap-1">
      {presences.length ? <div className={sectionHeadingClass}>{t('assistantPresences.title')}</div> : null}
      <div className="grid min-w-0 grid-cols-1 gap-1">
        {presences.map((presence) => (
          <CurrentPersonalAssistantRow
            currentUserId={currentUserId}
            key={presence.id}
            presence={presence}
            removePending={removePersonalAssistant.isPending}
            onRemove={() => {
              if (activeChannel) removePersonalAssistant.mutate(activeChannel.id)
            }}
          />
        ))}
      </div>
      {canManage && !searching && !hasMine ? (
        <ChannelActionButton
          className="admin-button admin-button-secondary ml-3 justify-self-start"
          disabled={addPersonalAssistant.isPending}
          onClick={() => {
            if (activeChannel) addPersonalAssistant.mutate(activeChannel.id)
          }}
          type="button"
        >
          {addPersonalAssistant.isPending ? t('members.adding') : t('assistantPresences.addMine')}
        </ChannelActionButton>
      ) : null}
    </section>
  )
}
