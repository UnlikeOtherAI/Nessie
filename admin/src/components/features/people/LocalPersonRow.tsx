import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalPerson } from '@nessie/schemas'

import type { AgentRecord } from '../../../lib/api-client'
import { useSetUserDeactivated, useUpdateUserRole } from '../../../facades/users/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import i18n from '../../../i18n/i18n'
import { Pill } from '../../primitives/Pill'
import { Card } from '../../shared/Card'
import { FormError } from '../../shared/FormActions'
import { Select } from '../../shared/FormControls'
import { UserAvatar } from '../../shared/UserAvatar'
import { OwnershipTransferDialog } from './OwnershipTransferDialog'
import { PersonAgents } from '../members/PersonAgents'

/** The local install's organisation roles, managed by its owners and admins. */
export const LOCAL_ROLE_OPTIONS = [
  { value: 'admin' },
  { value: 'member' },
  { value: 'viewer' },
] as const

const roleWord = (role: string): string =>
  role === 'owner' || LOCAL_ROLE_OPTIONS.some((option) => option.value === role)
    ? i18n.t(`people.${role}`, { ns: 'settings' })
    : role

/** "Design, Sales", or "No team": the organisation roster's team column, in words. */
export const localTeamsLine = (person: Pick<LocalPerson, 'teams'>): string =>
  person.teams.length > 0 ? person.teams.map((team) => team.name).join(', ') : i18n.t('people.noTeam', { ns: 'settings' })

type LocalPersonRowProps = {
  /** Owners and admins may change roles and access; other members see them, greyed. */
  canManage: boolean
  canTransferOwnership?: boolean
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
export const LocalPersonRow = ({
  canManage, canTransferOwnership = false, isSelf, ownedAgents, person, scope, token,
}: LocalPersonRowProps) => {
  const { t } = useTranslation('settings')
  const updateRole = useUpdateUserRole()
  const setDeactivated = useSetUserDeactivated()
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const deactivated = person.status === 'DEACTIVATED'
  const busy = updateRole.isPending || setDeactivated.isPending

  const act = async (run: () => Promise<unknown>, fallbackKey: 'changeRoleFailed' | 'memberUpdateFailed') => {
    setError(null)
    try {
      await run()
    } catch (caught) {
      setError(formErrorMessage(caught, t(`people.${fallbackKey}`)))
    }
  }

  return (
    <>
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
              {isSelf ? <span className="ml-1 text-[color:var(--tx3)]">{t('people.you')}</span> : null}
            </div>
            <div className="mt-1 truncate text-sm text-[color:var(--tx2)]">
              {scope === 'team' && person.teamRole
                ? [person.email, t('people.roleInTeam', { role: roleWord(person.teamRole) })].join(' · ')
                : [person.email, localTeamsLine(person)].join(' · ')}
            </div>
          </div>
        </div>
        {deactivated ? (
          <Pill className="shrink-0" radius="chip" size="sm" tone="warning" uppercase={false}>
            {t('people.deactivated')}
          </Pill>
        ) : null}
      </div>

      {/* This person's agents, at the organisation's scope. */}
      {ownedAgents ? <PersonAgents agents={ownedAgents} token={token} /> : null}

      {scope === 'organization' ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {person.orgRole === 'owner' ? <Pill size="sm" uppercase={false}>{roleWord('owner')}</Pill> : <Select
            aria-label={t('people.roleFor', { value: person.displayName })}
            disabled={!canManage || isSelf || deactivated || busy}
            onChange={(event) => void act(
              () => updateRole.mutateAsync({ role: event.target.value, userId: person.userId }),
              'changeRoleFailed',
            )}
            size="compact"
            value={person.orgRole}
          >
            {LOCAL_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{roleWord(option.value)}</option>
            ))}
          </Select>}
          {isSelf || person.orgRole === 'owner' ? null : (
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              disabled={!canManage || busy}
              onClick={() => void act(
                () => setDeactivated.mutateAsync({ deactivated: !deactivated, userId: person.userId }),
                'memberUpdateFailed',
              )}
              type="button"
            >
              {deactivated ? t('people.reactivate') : t('people.deactivate')}
            </button>
          )}
          {canTransferOwnership && !isSelf && !deactivated ? (
            <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
              onClick={() => setHandoverOpen(true)} type="button">{t('ownership.action')}</button>
          ) : null}
        </div>
      ) : null}

      <FormError className="mt-2">{error}</FormError>
    </Card>
    <OwnershipTransferDialog memberId={person.userId} name={person.displayName}
      onClose={() => setHandoverOpen(false)} open={handoverOpen} />
    </>
  )
}
