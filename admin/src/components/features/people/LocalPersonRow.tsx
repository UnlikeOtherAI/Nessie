import { useState } from 'react'
import type { LocalPerson } from '@nessie/schemas'

import type { AgentRecord } from '../../../lib/api-client'
import { useSetUserDeactivated, useUpdateUserRole } from '../../../facades/users/hooks'
import { Pill } from '../../primitives/Pill'
import { Card } from '../../shared/Card'
import { FormError } from '../../shared/FormActions'
import { Select } from '../../shared/FormControls'
import { UserAvatar } from '../../shared/UserAvatar'
import { PersonAgents } from '../members/PersonAgents'

/** The local install's organisation roles, which only its owner changes. */
export const LOCAL_ROLE_OPTIONS = [
  { value: 'owner', label: 'Owner' },
  { value: 'admin', label: 'Admin' },
  { value: 'member', label: 'Member' },
  { value: 'viewer', label: 'Viewer' },
] as const

const roleWord = (role: string): string =>
  LOCAL_ROLE_OPTIONS.find((option) => option.value === role)?.label ?? role

/** "Design, Sales", or "No team": the organisation roster's team column, in words. */
export const localTeamsLine = (person: Pick<LocalPerson, 'teams'>): string =>
  person.teams.length > 0 ? person.teams.map((team) => team.name).join(', ') : 'No team'

type LocalPersonRowProps = {
  /** The owner may change roles and access; anyone else sees them, greyed. */
  canManage: boolean
  isSelf: boolean
  /** The organisation's roster only: an agent record names no team, so a team's roster lists none. */
  ownedAgents?: AgentRecord[] | undefined
  person: LocalPerson
  scope: 'organization' | 'team'
  token: string | null
}

/**
 * One person on an install with no sign-in provider: who they are, their role,
 * their teams, and at the organisation's scope the agents they steward. There
 * the owner changes their role and deactivates or reactivates them; at a
 * team's the row says their role in that team.
 */
export const LocalPersonRow = ({ canManage, isSelf, ownedAgents, person, scope, token }: LocalPersonRowProps) => {
  const updateRole = useUpdateUserRole()
  const setDeactivated = useSetUserDeactivated()
  const [error, setError] = useState<string | null>(null)
  const deactivated = person.status === 'DEACTIVATED'
  const busy = updateRole.isPending || setDeactivated.isPending

  const act = async (run: () => Promise<unknown>, fallback: string) => {
    setError(null)
    try {
      await run()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : fallback)
    }
  }

  return (
    <Card variant="row">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <UserAvatar
            avatarAttachmentId={person.avatarAttachmentId}
            avatarUrl={person.avatarUrl}
            className={deactivated ? 'opacity-60' : undefined}
            displayName={person.displayName}
            size={40}
            token={token}
            userId={person.userId}
          />
          <div className="min-w-0">
            <div className="truncate font-semibold text-[color:var(--tx)]">
              {person.displayName}
              {isSelf ? <span className="ml-1 text-[color:var(--tx3)]">(You)</span> : null}
            </div>
            <div className="mt-1 truncate text-sm text-[color:var(--tx2)]">
              {scope === 'team' && person.teamRole
                ? [person.email, `${roleWord(person.teamRole)} in this team`].join(' · ')
                : [person.email, localTeamsLine(person)].join(' · ')}
            </div>
          </div>
        </div>
        {deactivated ? (
          <Pill className="shrink-0" radius="chip" size="sm" tone="warning" uppercase={false}>
            Deactivated
          </Pill>
        ) : null}
      </div>

      {/* This person's agents, at the organisation's scope. */}
      {ownedAgents ? <PersonAgents agents={ownedAgents} token={token} /> : null}

      {scope === 'organization' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Select
            aria-label={`Role for ${person.displayName}`}
            disabled={!canManage || busy}
            onChange={(event) => void act(
              () => updateRole.mutateAsync({ role: event.target.value, userId: person.userId }),
              'Couldn’t change their role. Try again.',
            )}
            size="compact"
            value={person.orgRole}
          >
            {LOCAL_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </Select>
          {isSelf ? null : (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!canManage || busy}
              onClick={() => void act(
                () => setDeactivated.mutateAsync({ deactivated: !deactivated, userId: person.userId }),
                'Couldn’t update this member. Try again.',
              )}
              type="button"
            >
              {deactivated ? 'Reactivate' : 'Deactivate'}
            </button>
          )}
        </div>
      ) : null}

      <FormError className="mt-2">{error}</FormError>
    </Card>
  )
}
