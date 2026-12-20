import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../../components/primitives/Notice'
import { Input } from '../../../components/shared/FormControls'
import { Section } from '../../../components/shared/PageBody'
import {
  AvailableUserRow,
  CurrentUserRow,
  type MemberUser,
} from '../../../components/shared/channel-members/MemberUserRow'
import { useUserMemberFilters } from '../../../components/shared/channel-members/useMemberFilters'
import { FormError } from '../../../components/shared/FormActions'
import {
  useAddProjectMember,
  useProjectMembers,
  useRemoveProjectMember,
} from '../../../facades/projects/hooks'
import { useUsers } from '../../../facades/users/hooks'
import type { ProjectRecord } from '../../../lib/api-client'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useMayInviteToTeam } from '../../../facades/users/team-members'
import { MemberInvitationDialog } from '../../../components/features/settings/MemberInvitationDialog'
import { projectChangeRefusal } from './project-settings-presentation'

type ProjectPeopleSectionProps = {
  /**
   * `useCanModifyProject` — any member of the project, or an organisation owner
   * or admin. Gates adding and removing; the roster itself is readable by
   * everyone who can open the project.
   */
  canModify: boolean
  project: ProjectRecord
}

/**
 * Settings › People: the project's roster, and the one place it is managed.
 * It was a dialog opened from the header's Members button and the Overview's
 * People tile; both doorways now come here. Project membership is Nessie's own
 * (docs/standards/team-model.md), with one exception the server refuses and
 * this section says in words: a project that mirrors a sign-in provider team.
 */
export const ProjectPeopleSection = ({ canModify, project }: ProjectPeopleSectionProps) => {
  const { t } = useTranslation('projects')
  const { me } = useAuthSession()
  const { data: members = [] } = useProjectMembers(project.id)
  const { data: users = [] } = useUsers()
  const addMember = useAddProjectMember()
  const removeMember = useRemoveProjectMember()
  const [search, setSearch] = useState('')
  // Someone from outside, to this project only (docs/standards/project-guests.md):
  // the doorway where the question comes up, for whoever UnlikeOtherAI lets add people to this team.
  const canInviteGuest = useMayInviteToTeam(canModify && me?.context.standing !== 'guest'
    && me?.context.teamInterface !== 'family')
  const [guestOpen, setGuestOpen] = useState(false)
  // A refused add or remove (a team-mirrored project, a person who is no
  // longer in the organisation) is said here, in the page's words.
  const [refusal, setRefusal] = useState<string | null>(null)
  const onRefused = {
    onError: (cause: unknown) => setRefusal(projectChangeRefusal(cause)),
    onSuccess: () => setRefusal(null),
  }
  const membershipManagedBySso = project.membershipManagedBySso === true
  const memberUsers: MemberUser[] = members.map((member) => ({
    displayName: member.displayName,
    email: member.email,
    id: member.userId,
    ...(member.guest ? { guest: true } : {}),
  }))
  const { availableUsers, filteredUsers } = useUserMemberFilters<MemberUser>({
    allUsers: users,
    members: memberUsers,
    search,
  })

  return (
    <Section
      description={t('projectSettings.peopleDescription', { count: members.length })}
      title={t('navigation.tileLabels.people')}
    >
      <Input
        aria-label={t('projectSettings.searchPeople')}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('projectSettings.searchPeoplePlaceholder')}
        value={search}
      />
      <FormError>{refusal ?? undefined}</FormError>
      {membershipManagedBySso ? (
        <Notice size="sm" tone="neutral">{t('projectSettings.changeRefusal.membershipManaged')}</Notice>
      ) : null}

      <div className="grid gap-0.5" aria-label={t('membersDialog.inProject')} role="group">
        {filteredUsers.map((user) => (
          <CurrentUserRow
            canRemove={canModify && !membershipManagedBySso}
            currentUserId={me?.user.id ?? ''}
            key={user.id}
            onRemove={(userId) => removeMember.mutate({ projectId: project.id, userId }, onRefused)}
            removeLabel={t('membersDialog.remove')}
            removePending={removeMember.isPending}
            user={user}
          />
        ))}
        {filteredUsers.length === 0 ? (
          <p className="px-3 py-4 text-sm text-[color:var(--tx3)]">{t('projectSettings.peopleNoMatches')}</p>
        ) : null}
      </div>

      {canModify && !membershipManagedBySso && availableUsers.length > 0 ? (
        <div className="grid gap-0.5 border-t border-[color:var(--sep)] pt-3" aria-label={t('membersDialog.add')} role="group">
          <p className="px-3 text-xs font-semibold text-[color:var(--tx3)]">{t('projectSettings.addToThisProject')}</p>
          {availableUsers.map((user) => (
            <AvailableUserRow
              addPending={addMember.isPending}
              key={user.id}
              onAdd={(userId) => addMember.mutate({ projectId: project.id, userId }, onRefused)}
              user={user}
            />
          ))}
        </div>
      ) : null}

      {canInviteGuest ? (
        <div className="border-t border-[color:var(--sep)] pt-3">
          <button className="admin-button admin-button-secondary" onClick={() => setGuestOpen(true)} type="button">
            {t('projectSettings.inviteGuest')}
          </button>
          <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('projectSettings.inviteGuestHelp')}</p>
        </div>
      ) : null}
      <MemberInvitationDialog initialMode="guest" onClose={() => setGuestOpen(false)} open={guestOpen}
        projectId={project.id} scope="team" />
    </Section>
  )
}
