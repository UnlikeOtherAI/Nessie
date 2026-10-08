import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalPerson } from '@nessie/schemas'

import type { AgentRecord } from '../../../lib/api-client'
import { useSetUserDeactivated, useUpdateUserRole } from '../../../facades/users/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import i18n from '../../../i18n/i18n'
import { Pill } from '../../primitives/Pill'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { FormError } from '../../shared/FormActions'
import { Row } from '../../shared/RowList'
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
  const menu = useContextMenu()
  const menuButton = useRef<HTMLButtonElement | null>(null)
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

  // One control per person: it reads as their role and opens one menu that
  // holds the roles and, under a rule, what is done rarely — taking access
  // away, handing the organisation over. A second button beside the role
  // would be a second kind of dropdown for the same person.
  const manageable = scope === 'organization' && !isSelf && person.orgRole !== 'owner'
  const roleItems: ContextMenuItem[] = deactivated ? [] : LOCAL_ROLE_OPTIONS.map((option) => ({
    kind: 'radio' as const,
    id: `role-${option.value}`,
    label: roleWord(option.value),
    checked: person.orgRole === option.value,
    onSelect: () => {
      if (option.value === person.orgRole) return
      void act(() => updateRole.mutateAsync({ role: option.value, userId: person.userId }), 'changeRoleFailed')
    },
  }))
  const actionItems: ContextMenuItem[] = [
    {
      kind: 'item' as const,
      id: 'access',
      label: deactivated ? t('people.reactivate') : t('people.deactivate'),
      destructive: !deactivated,
      onSelect: () => void act(
        () => setDeactivated.mutateAsync({ deactivated: !deactivated, userId: person.userId }),
        'memberUpdateFailed',
      ),
    },
    ...(canTransferOwnership && !deactivated ? [{
      kind: 'item' as const,
      id: 'ownership',
      label: t('ownership.action'),
      onSelect: () => setHandoverOpen(true),
    }] : []),
  ]
  const menuItems: ContextMenuItem[] = [
    ...roleItems,
    ...(roleItems.length > 0 ? [{ kind: 'separator' as const }] : []),
    ...actionItems,
  ]

  const controls = (
    <>
      {deactivated ? (
        <Pill className="shrink-0" radius="chip" size="sm" tone="warning" uppercase={false}>
          {t('people.deactivated')}
        </Pill>
      ) : null}
      {scope !== 'organization' ? null : !manageable ? (
        <Pill size="sm" uppercase={false}>{roleWord(person.orgRole)}</Pill>
      ) : (
        <>
          <button
            aria-expanded={menu.anchor !== null}
            aria-haspopup="menu"
            aria-label={t('people.roleFor', { value: person.displayName })}
            className="admin-input admin-input-compact admin-select text-left"
            disabled={!canManage || busy}
            onClick={(event) => menu.openFor(event.currentTarget)}
            ref={menuButton}
            type="button"
          >
            {roleWord(person.orgRole)}
          </button>
          <ContextMenu
            anchor={menu.anchor}
            items={menuItems}
            label={t('people.roleFor', { value: person.displayName })}
            onClose={menu.close}
            placement="bottom-end"
            returnFocusRef={menuButton}
          />
        </>
      )}
    </>
  )

  // One row of the shared list: who they are on the left, and what an owner
  // may change about them — role, access, ownership — at the row's end, so the
  // value is read and changed in the same place.
  return (
    <>
    <Row
      className="flex-wrap px-5 py-3"
      leading={(
        <UserAvatar
          avatarAttachmentId={person.avatarAttachmentId}
          avatarUrl={person.avatarUrl}
          className={deactivated ? 'opacity-60' : undefined}
          displayName={person.displayName}
          size={40}
          token={token}
          userId={person.userId}
        />
      )}
      subtitle={scope === 'team' && person.teamRole
        ? [person.email, t('people.roleInTeam', { role: roleWord(person.teamRole) })].join(' · ')
        : [person.email, localTeamsLine(person)].join(' · ')}
      title={(
        <span className="font-semibold">
          {person.displayName}
          {isSelf ? <span className="ml-1 font-normal text-[color:var(--tx3)]">{t('people.you')}</span> : null}
        </span>
      )}
      trailing={controls}
    >
      {/* This person's agents, at the organisation's scope. */}
      {ownedAgents ? <PersonAgents agents={ownedAgents} flush token={token} /> : null}
      <FormError className="mt-2">{error}</FormError>
    </Row>
    <OwnershipTransferDialog memberId={person.userId} name={person.displayName}
      onClose={() => setHandoverOpen(false)} open={handoverOpen} />
    </>
  )
}
