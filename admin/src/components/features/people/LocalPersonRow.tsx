import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAdminRole, type LocalPerson } from '@nessie/schemas'

import type { AgentRecord } from '../../../lib/api-client'
import { useSetUserDeactivated, useUpdateUserRole } from '../../../facades/users/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import i18n from '../../../i18n/i18n'
import { Pill } from '../../primitives/Pill'
import { Icon } from '../../primitives/icons'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { FormError } from '../../shared/FormActions'
import { Select } from '../../shared/FormControls'
import { Row } from '../../shared/RowList'
import { UserAvatar } from '../../shared/UserAvatar'
import { OwnershipTransferDialog } from './OwnershipTransferDialog'
import { MemberSupervisionDialogs } from '../supervision/SupervisionDialogs'
import { Dialog } from '../../shared/Dialog'
import { SectionAccessMatrix } from '../settings/SectionAccessMatrix'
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
  sectionTeamId?: string | undefined
  canManage: boolean
  canTransferOwnership?: boolean
  isSelf: boolean
  /** The working team's roster, read by one of its admins: the row offers Supervision. */
  canSupervise?: boolean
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
  sectionTeamId, canManage, canSupervise = false, canTransferOwnership = false,
  isSelf, ownedAgents, person, scope, token,
}: LocalPersonRowProps) => {
  const { t } = useTranslation('settings')
  const updateRole = useUpdateUserRole()
  const setDeactivated = useSetUserDeactivated()
  const [sectionsOpen, setSectionsOpen] = useState(false)
  const [handoverOpen, setHandoverOpen] = useState(false)
  const [supervisionOpen, setSupervisionOpen] = useState(false)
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

  // The role is the value a person reads and changes in the row; what is done
  // rarely — taking access away, handing the organisation over — sits behind
  // one menu rather than as two more buttons beside it.
  const manageable = scope === 'organization' && !isSelf
  const menuItems: ContextMenuItem[] = [
    ...(sectionTeamId && !deactivated ? [{ kind: 'item' as const, id: 'section-access',
      label: t('sectionAccess.personal'), onSelect: () => setSectionsOpen(true) }] : []),
    ...(manageable && person.orgRole !== 'owner' ? [{
      kind: 'item' as const,
      id: 'access',
      label: deactivated ? t('people.reactivate') : t('people.deactivate'),
      destructive: !deactivated,
      disabled: !canManage,
      onSelect: () => void act(
        () => setDeactivated.mutateAsync({ deactivated: !deactivated, userId: person.userId }),
        'memberUpdateFailed',
      ),
    }] : []),
    // Supervision is one team's, so the team's roster offers it, for an
    // ordinary member and never for the reader themselves.
    ...(scope === 'team' && canSupervise && !isSelf && !deactivated
      && !isAdminRole(person.orgRole) && !isAdminRole(person.teamRole) ? [{
      kind: 'item' as const,
      id: 'supervision',
      label: t('supervision.title'),
      onSelect: () => setSupervisionOpen(true),
    }] : []),
    ...(manageable && canTransferOwnership && !deactivated ? [{
      kind: 'item' as const,
      id: 'ownership',
      label: t('ownership.action'),
      onSelect: () => setHandoverOpen(true),
    }] : []),
  ]

  const controls = (
    <>
      {deactivated ? (
        <Pill className="shrink-0" radius="chip" size="sm" tone="warning" uppercase={false}>
          {t('people.deactivated')}
        </Pill>
      ) : null}
      {scope !== 'organization' ? null : person.orgRole === 'owner' ? (
        <Pill size="sm" uppercase={false}>{roleWord('owner')}</Pill>
      ) : (
        <Select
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
        </Select>
      )}
      {menuItems.length > 0 ? (
        <>
          <button
            aria-expanded={menu.anchor !== null}
            aria-haspopup="menu"
            aria-label={t('people.moreActionsFor', { value: person.displayName })}
            className="settings-row-icon-action settings-row-icon-action-compact"
            disabled={busy}
            onClick={(event) => menu.openFor(event.currentTarget)}
            ref={menuButton}
            title={t('people.moreActionsFor', { value: person.displayName })}
            type="button"
          >
            <Icon name="ellipsis" size="md" />
          </button>
          <ContextMenu
            anchor={menu.anchor}
            items={menuItems}
            label={t('people.moreActionsFor', { value: person.displayName })}
            onClose={menu.close}
            placement="bottom-end"
            returnFocusRef={menuButton}
          />
        </>
      ) : null}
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
    {sectionsOpen && sectionTeamId && <Dialog open title={person.displayName} onClose={() => setSectionsOpen(false)}>
      <SectionAccessMatrix teamId={sectionTeamId} subject={person.userId} />
    </Dialog>}
    <OwnershipTransferDialog memberId={person.userId} name={person.displayName}
      onClose={() => setHandoverOpen(false)} open={handoverOpen} />
    {canSupervise ? (
      <MemberSupervisionDialogs member={{ userId: person.userId, name: person.displayName }}
        onClose={() => setSupervisionOpen(false)} open={supervisionOpen} />
    ) : null}
    </>
  )
}
