import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { useAddChannelMember, useRemoveChannelMember } from '../../../../facades/channels/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type {
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../../lib/api-client'
import { AvailableUserRow, CurrentUserRow } from '../../../shared/channel-members/MemberUserRow'
import { useUserMemberFilters } from '../../../shared/channel-members/useMemberFilters'
import { FormError } from '../../../shared/FormActions'
import { Input } from '../../../shared/FormControls'
import { ChannelPersonalAssistantPresences } from '../panels/ChannelPersonalAssistantPresences'
import { isRoom } from './details-sections'

/**
 * Whether people can be added here at all, and by this reader: a direct
 * message is a fixed group the member routes refuse to change, and in a room
 * `viewerCanManage` (any member, or an organisation owner or admin) is the
 * server's own answer (`canModifyChannel`).
 */
export const canAddPeople = (channel: ChannelRecord): boolean =>
  isRoom(channel) && channel.viewerCanManage

type DetailsPeopleProps = {
  /**
   * The assistants standing in a direct conversation with one agent. Such a
   * conversation has neither an Agents section here nor a roster of its own,
   * so they are listed, and yours is added, under its people. Absent
   * everywhere else: a room's are under Agents.
   */
  assistantPresences?: PersonalAssistantPresenceParticipant[]
  channel: ChannelRecord
  channelUsers: UserRecord[]
  currentUserId: string
}

/**
 * Details › People: who is in this conversation, and removing them. Adding is
 * the screen over this one (`/info/members/add`), opened from the header's
 * Add. Agents are not people and are placed under Agents, by a narrower
 * authority than adding a person — the one line below says who, so nobody
 * looks for them here. A person's own assistant is the exception in a direct
 * conversation with one agent (`assistantPresences`).
 */
export const DetailsPeople = ({ assistantPresences, channel, channelUsers, currentUserId }: DetailsPeopleProps) => {
  const { t } = useTranslation('channels')
  const removeMember = useRemoveChannelMember()
  const [search, setSearch] = useState('')
  const { filteredUsers } = useUserMemberFilters({ allUsers: [], members: channelUsers, search })
  const room = isRoom(channel)

  return (
    <div className="grid gap-3">
      <p className="text-sm text-[color:var(--tx2)]">
        {room
          ? t('overhaul.agentsUnderAgents')
          : t('overhaul.dmPrivacy')}
      </p>
      <Input
        aria-label={t('overhaul.searchPeople')}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('overhaul.searchPeople')}
        value={search}
      />
      <FormError>
        {removeMember.error ? formErrorMessage(removeMember.error, t('overhaul.removePersonFailed')) : undefined}
      </FormError>
      <div className="grid gap-0.5">
        {filteredUsers.map((person) => (
          <CurrentUserRow
            // A direct message's participants are fixed: nobody removes one.
            canRemove={room && channel.viewerCanManage}
            currentUserId={currentUserId}
            key={person.id}
            onRemove={(userId) => removeMember.mutate({ channelId: channel.id, userId })}
            removeLabel={t('overhaul.removeFromChannel')}
            removePending={removeMember.isPending}
            user={person}
          />
        ))}
        {filteredUsers.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">{t('overhaul.noPeopleMatch')}</p>
        ) : null}
      </div>
      {assistantPresences ? (
        <ChannelPersonalAssistantPresences
          activeChannel={channel}
          currentUserId={currentUserId}
          isPersonalAssistantConversation={false}
          presences={assistantPresences}
        />
      ) : null}
    </div>
  )
}

type DetailsAddPeopleProps = {
  allUsers: UserRecord[]
  channel: ChannelRecord
  channelUsers: UserRecord[]
  currentUserId: string
}

/** The screen over People that adds a person to a room. */
export const DetailsAddPeople = ({ allUsers, channel, channelUsers, currentUserId }: DetailsAddPeopleProps) => {
  const { t } = useTranslation('channels')
  const addMember = useAddChannelMember()
  const [search, setSearch] = useState('')
  const others = useMemo(
    () => allUsers.filter((person) => person.id !== currentUserId),
    [allUsers, currentUserId],
  )
  const { availableUsers } = useUserMemberFilters({ allUsers: others, members: channelUsers, search })

  if (!canAddPeople(channel)) {
    return (
      <p className="py-8 text-center text-sm text-[color:var(--tx3)]">
        {isRoom(channel)
          ? t('overhaul.peopleAddPermission')
          : t('overhaul.dmPrivacy')}
      </p>
    )
  }

  return (
    <div className="grid gap-3">
      <Input
        aria-label={t('overhaul.findPeopleAdd')}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('overhaul.nameOrEmail')}
        value={search}
      />
      <p className="text-xs text-[color:var(--tx3)]">{t('overhaul.alreadyInConversation')}</p>
      <FormError>
        {addMember.error ? formErrorMessage(addMember.error, t('overhaul.addPersonFailed')) : undefined}
      </FormError>
      <div className="grid gap-0.5">
        {availableUsers.map((person) => (
          <AvailableUserRow
            addPending={addMember.isPending}
            key={person.id}
            onAdd={(userId) => addMember.mutate({ channelId: channel.id, userId })}
            user={person}
          />
        ))}
        {availableUsers.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">{t('overhaul.noPeopleAvailable')}</p>
        ) : null}
      </div>
    </div>
  )
}
