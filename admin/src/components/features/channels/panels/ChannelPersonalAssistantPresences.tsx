import { ChannelActionButton } from '../../../shared/interface/ChannelActionButton'
import { useTranslation } from 'react-i18next'
import type { ChannelRecord, PersonalAssistantPresenceParticipant } from '../../../../lib/api-client'
import {
  useAddPersonalAssistantPresence,
  useRemovePersonalAssistantPresence,
} from '../../../../facades/personal-assistant/hooks'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { CurrentPersonalAssistantRow } from '../../../shared/channel-members/MemberAgentRow'

/**
 * Colleagues' assistants standing in this conversation, plus the control to
 * add or remove your own. It renders from the Agents list, from a room's
 * Details › Agents and — for a direct conversation with one agent, which has
 * neither — from Details › People, so the presence roster has one
 * implementation rather than one per panel.
 *
 * Returns null when there is nothing to say and nothing to do.
 */
export const ChannelPersonalAssistantPresences = ({
  activeChannel,
  currentUserId,
  isPersonalAssistantConversation,
  presences,
}: {
  activeChannel: ChannelRecord | null
  currentUserId: string
  isPersonalAssistantConversation: boolean
  presences: PersonalAssistantPresenceParticipant[]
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

  if (presences.length === 0 && !canManage) return null

  return (
    <article className="admin-card p-4">
      <SectionLabel>{t('assistantPresences.title')}</SectionLabel>
      <p className="mt-2 text-sm leading-6 text-[color:var(--tx2)]">
        {t('assistantPresences.description')}
      </p>
      <div className="mt-3 grid gap-1">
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
      {canManage && !hasMine ? (
        <ChannelActionButton
          className="admin-button admin-button-secondary mt-3"
          disabled={addPersonalAssistant.isPending}
          onClick={() => {
            if (activeChannel) addPersonalAssistant.mutate(activeChannel.id)
          }}
          type="button"
        >
          {addPersonalAssistant.isPending ? t('members.adding') : t('assistantPresences.addMine')}
        </ChannelActionButton>
      ) : null}
    </article>
  )
}
