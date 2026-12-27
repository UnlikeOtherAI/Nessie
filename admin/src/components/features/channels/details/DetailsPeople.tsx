import { useTranslation } from 'react-i18next'
import { useMemo, useState } from 'react'
import { useAddChannelMember, useRemoveChannelMember } from '../../../../facades/channels/hooks'
import type { useUsers } from '../../../../facades/users/hooks'
import { QueryState, type QueryStateProps } from '../../../shared/QueryState'
import { useProjectMembers } from '../../../../facades/projects/hooks'
import { formErrorMessage } from '../../../../facades/forms/form-errors'
import type {
  ChannelRecord,
  PersonalAssistantPresenceParticipant,
  UserRecord,
} from '../../../../lib/api-client'
import { AvailableUserRow, CurrentUserRow } from '../../../shared/channel-members/MemberUserRow'
import { useUserMemberFilters } from '../../../shared/channel-members/useMemberFilters'
import { ChannelPersonalAssistantPresences } from '../panels/ChannelPersonalAssistantPresences'
import { DetailsRosterFrame } from './DetailsRosterFrame'
import { filterChannelAddCandidates } from './channel-add-candidates'
import { isRoom } from './details-sections'

/**
 * Whether people can be added here at all, and by this reader: a direct
 * message is a fixed group the member routes refuse to change, and in a room
 * `viewerCanManage` (any member, or an organisation owner or admin) is the
 * server's own answer (`canModifyChannel`).
 */
export const canAddPeople = (channel: ChannelRecord): boolean =>
  isRoom(channel) && channel.viewerCanManage

const PeopleRead = ({ query }: Pick<QueryStateProps, 'query'>) => {
  const { t: settingsText } = useTranslation('settings')
  return (
    <QueryState
      errorLabel={settingsText('people.peopleLoadFailed')}
      loadingLabel={settingsText('people.loadingPeople')}
      query={query}
    >
      {() => null}
    </QueryState>
  )
}

type DetailsPeopleProps = {
  usersQuery: ReturnType<typeof useUsers>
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
export const DetailsPeople = ({
  assistantPresences, channel, channelUsers, currentUserId, usersQuery,
}: DetailsPeopleProps) => {
  const { t } = useTranslation('channels')
  const removeMember = useRemoveChannelMember()
  const [search, setSearch] = useState('')
  const { filteredUsers } = useUserMemberFilters({ allUsers: [], members: channelUsers, search })
  const room = isRoom(channel)
  const ready = usersQuery.isSuccess

  return (
    <DetailsRosterFrame
      error={removeMember.error ? formErrorMessage(removeMember.error, t('overhaul.removePersonFailed')) : undefined}
      intro={
        <p className="text-sm text-[color:var(--tx2)]">
          {room ? t('overhaul.agentsUnderAgents') : t('overhaul.dmPrivacy')}
        </p>
      }
      onSearchChange={setSearch}
      search={search}
      searchLabel={t('overhaul.searchPeople')}
      searchPlaceholder={t('overhaul.searchPeople')}
    >
      <div className="grid gap-0.5">
        <PeopleRead query={usersQuery} />
        {ready && filteredUsers.map((person) => (
          <CurrentUserRow
            canRemove={room && channel.viewerCanManage}
            currentUserId={currentUserId}
            key={person.id}
            onRemove={(userId) => removeMember.mutate({ channelId: channel.id, userId })}
            removeLabel={t('overhaul.removeFromChannel')}
            removePending={removeMember.isPending}
            user={person}
          />
        ))}
        {ready && filteredUsers.length === 0 ? (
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
    </DetailsRosterFrame>
  )
}

type DetailsAddPeopleProps = {
  usersQuery: ReturnType<typeof useUsers>
  channel: ChannelRecord
  channelUsers: UserRecord[]
  currentUserId: string
}

/** The screen over People that adds a person to a room. */
export const DetailsAddPeople = ({
  channel, channelUsers, currentUserId, usersQuery,
}: DetailsAddPeopleProps) => {
  const { t } = useTranslation('channels')
  const addMember = useAddChannelMember()
  const [search, setSearch] = useState('')
  const isProjectChannel = channel.scope === 'project' && Boolean(channel.projectId)
  // Only a guest needs the project check. Keep verified team members available if that read fails.
  const checkGuests = canAddPeople(channel) && isProjectChannel && usersQuery.isSuccess
    && usersQuery.data.some((person) => person.guest && !person.deactivatedAt
      && person.id !== currentUserId && !person.channelIds.includes(channel.id))
  const project = useProjectMembers(checkGuests ? channel.projectId : null)
  const projectMembers = checkGuests && project.isSuccess && !project.isFetching ? project.data : null
  const others = useMemo(() => filterChannelAddCandidates(usersQuery.data ?? [], {
    channel, currentUserId,
    projectMemberIds: projectMembers && new Set(projectMembers.map((member) => member.userId)),
  }), [channel, currentUserId, projectMembers, usersQuery.data])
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
    <DetailsRosterFrame
      error={addMember.error ? formErrorMessage(addMember.error, t('overhaul.addPersonFailed')) : undefined}
      onSearchChange={setSearch}
      search={search}
      searchLabel={t('overhaul.findPeopleAdd')}
      searchPlaceholder={t('overhaul.nameOrEmail')}
      subtext={<p className="text-xs text-[color:var(--tx3)]">{t('overhaul.alreadyInConversation')}</p>}
    >
      <div className="grid gap-0.5">
        <PeopleRead query={usersQuery} />
        {checkGuests ? (
          <PeopleRead query={{ isError: project.isError, isLoading: project.isFetching, refetch: project.refetch }} />
        ) : null}
        {usersQuery.isSuccess && availableUsers.map((person) => (
          <AvailableUserRow
            addPending={addMember.isPending}
            key={person.id}
            onAdd={(userId) => addMember.mutate({ channelId: channel.id, userId })}
            user={person}
          />
        ))}
        {usersQuery.isSuccess && (!checkGuests || projectMembers) && availableUsers.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[color:var(--tx3)]">{t('overhaul.noPeopleAvailable')}</p>
        ) : null}
      </div>
    </DetailsRosterFrame>
  )
}
