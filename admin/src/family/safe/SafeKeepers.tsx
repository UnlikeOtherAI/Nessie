import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../components/primitives/Switch'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { useAddProjectMember, useProjectMembers, useRemoveProjectMember } from '../../facades/projects/hooks'
import { useMemberSupervision } from '../../facades/supervision/hooks'
import { useLocalRoster } from '../../facades/users/member-roster'
import { claimError } from '../../lib/claimed-errors'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { FamilyButton, FamilyPicture } from '../shell'
import { safePeople, type RosterPerson, type SafePerson } from './safe-model'

/** A person's picture on their row: the reader's own as they set it, anyone else's through the shared avatar. */
const KeeperPicture = ({ person }: { person: SafePerson }) => {
  const { me, token } = useAuthSession()
  return person.userId === me?.user.id ? <FamilyPicture size={36} />
    : <UserAvatar displayName={person.name} size={36} token={token} userId={person.userId} />
}

/**
 * One grown-up and their switch. A supervised member is never listed: their
 * row asks the supervision read and draws nothing for a child, and the server
 * refuses to add a supervised member to a protected project whatever a client
 * sends (`POST /api/v1/tasks/projects/:projectId/members`).
 */
const GrownUpRow = ({ inSafe, onToggle, pending, person }: {
  inSafe: boolean
  onToggle: (next: boolean) => void
  pending: boolean
  person: SafePerson
}) => {
  const { t } = useTranslation('family-safe')
  const supervision = useMemberSupervision(person.userId)
  if (supervision.isPending || supervision.data?.supervised !== false) return null
  return (
    <li className="fsafe-keeper">
      <KeeperPicture person={person} />
      <span className="fsafe-keeper-name">{person.name}</span>
      <span className="fsafe-keeper-state" id={`fsafe-keeper-${person.userId}`}>
        {inSafe ? t('keepers.in') : t('keepers.out')}
      </span>
      <Switch
        checked={inSafe}
        describedBy={`fsafe-keeper-${person.userId}`}
        disabled={pending}
        label={t('keepers.switch', { name: person.name })}
        onChange={onToggle}
      />
    </li>
  )
}

/**
 * Who can open the Safe: the parents always, and any other grown-up a parent
 * switches on here. Switching someone on makes them a member of the parents'
 * project and off removes them, the ordinary project membership a work team
 * edits on a project's Members tab. Children never appear.
 */
export const SafeKeepers = ({ projectId }: { projectId: string }) => {
  const { t } = useTranslation('family-safe')
  const { me } = useAuthSession()
  const teamId = me?.context.teamId
  const roster = useLocalRoster('team', 'ACTIVE', Boolean(teamId), teamId)
  const members = useProjectMembers(projectId)
  const add = useAddProjectMember()
  const remove = useRemoveProjectMember()
  const [error, setError] = useState<string | null>(null)
  const memberIds = new Set((members.data ?? []).map((member) => member.userId))
  const people = safePeople(roster.items as readonly RosterPerson[])
  const parents = people.filter((person) => person.parent)
  const grownUps = people.filter((person) => !person.parent && person.userId !== me?.user.id)
  const pending = add.isPending || remove.isPending

  if (roster.query.isPending || members.isPending) return <p className="fsafe-status" role="status">{t('keepers.loading')}</p>
  if (roster.query.isError || members.isError) {
    return (
      <div className="fsafe-status">
        <p role="alert">{t('keepers.error')}</p>
        <FamilyButton onClick={() => { void roster.query.refetch(); void members.refetch() }} tone="quiet">{t('retry')}</FamilyButton>
      </div>
    )
  }

  const toggle = (person: SafePerson, next: boolean) => {
    setError(null)
    const failed = (failure: unknown) => {
      claimError(failure)
      setError(t(next ? 'keepers.addFailed' : 'keepers.removeFailed', { name: person.name }))
    }
    if (next) add.mutate({ projectId, userId: person.userId }, { onError: failed })
    else remove.mutate({ projectId, userId: person.userId }, { onError: failed })
  }

  return (
    <div className="fsafe-tab">
      <p className="fsafe-keepers-intro">{t('keepers.intro')}</p>
      {error ? <p className="fsafe-error" role="alert">{error}</p> : null}
      <h3 className="fsafe-keepers-heading">{t('keepers.parents')}</h3>
      <ul className="fsafe-keepers">
        {parents.map((person) => (
          <li className="fsafe-keeper" key={person.userId}>
            <KeeperPicture person={person} />
            <span className="fsafe-keeper-name">{person.name}</span>
            <span className="fsafe-keeper-state">{t('keepers.always')}</span>
          </li>
        ))}
      </ul>
      <h3 className="fsafe-keepers-heading">{t('keepers.grownUps')}</h3>
      {grownUps.length === 0 ? <p className="fsafe-keepers-note">{t('keepers.none')}</p> : null}
      <ul className="fsafe-keepers">
        {grownUps.map((person) => (
          <GrownUpRow
            inSafe={memberIds.has(person.userId)}
            key={person.userId}
            onToggle={(next) => toggle(person, next)}
            pending={pending}
            person={person}
          />
        ))}
      </ul>
      <p className="fsafe-keepers-note">{t('keepers.childrenNote')}</p>
    </div>
  )
}
