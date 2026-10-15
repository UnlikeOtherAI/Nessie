import type { CommsContactIdentity } from '@nessie/schemas'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
import { Icon } from '../../../primitives/icons'
import { Row } from '../../../shared/RowList'
import { CommsProviderMark } from '../CommsProviderMark'
import { channelKey } from './contact-presentation'
import { crmRecordPath } from '../../../../facades/comms-crm/records'

/**
 * One way a person reached us (surfaces.md §3.2): the channel's mark, the name
 * that channel gave beside its key, the accounts it came through and when,
 * and its exact CRM assignment. A manager can correct that assignment or move
 * the identity to a separate contact. Identities are created by traffic.
 */
export const IdentityRow = ({ identity, onAssign, onMoveOut, only, standing, teamId }: {
  identity: CommsContactIdentity
  onAssign: (identity: CommsContactIdentity) => void
  onMoveOut: (identity: CommsContactIdentity) => void
  /** The contact's only identity cannot leave it. */
  only: boolean
  /** Why the reader may not act, when they may not. */
  standing: string | undefined
  teamId: string
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const key = channelKey(identity)
  const firstSeen = new Date(identity.firstSeenAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })
  const reason = standing ?? (only ? t('contact.lastIdentity') : undefined)
  const assignment = identity.assignment
  const assignmentLabel = assignment?.status === 'ready' && assignment.label
    ? t(assignment.kind === 'business' ? 'assignment.currentBusiness'
      : assignment.kind === 'location' ? 'assignment.currentLocation' : 'assignment.currentPerson',
      { name: assignment.label })
    : assignment ? t(`assignment.${assignment.status}`) : t('assignment.unassigned')
  const seen = t('contact.seen', {
    first: firstSeen, last: formatRelativeTime(identity.lastSeenAt, i18n.language),
  })
  const via = identity.endpoints.length
    ? t('contact.via', { endpoints: identity.endpoints.map((endpoint) => endpoint.label).join(', ') })
    : null
  return (
    <Row
      leading={<CommsProviderMark provider={identity.provider} size={16} />}
      subtitle={<span className="block">
        {assignment?.status === 'ready' ? (
          <Link className="block whitespace-normal text-[color:var(--link)] hover:underline"
            to={crmRecordPath({ provider: assignment.provider, teamId,
              kind: assignment.kind === 'person' ? 'contacts' : assignment.kind === 'business'
                ? 'businesses' : 'objects', objectId: assignment.objectId }, assignment.recordId)}>
            {assignmentLabel}
          </Link>
        ) : <span className="block whitespace-normal">{assignmentLabel}</span>}
        <span className="block whitespace-normal break-words">{[via, seen].filter(Boolean).join(' · ')}</span>
      </span>}
      title={identity.senderLabel && identity.senderLabel !== key ? (
        <span className="block whitespace-normal">
          <span className="block font-semibold">{identity.senderLabel}</span>
          <span className="block break-all text-[color:var(--tx2)]">{key}</span>
        </span>
      ) : <span className="block break-all whitespace-normal font-semibold">{key}</span>}
      trailing={(
        <>
          <button className="admin-button admin-button-secondary admin-button-compact"
            disabled={Boolean(standing)} onClick={() => onAssign(identity)} title={standing} type="button">
            {t(assignment ? 'assignment.change' : 'assignment.assign')}
          </button>
          <button
            aria-expanded={menu.anchor !== null}
            aria-haspopup="menu"
            aria-label={t('contact.identityActions', { key })}
            className="comms-icon-button"
            onClick={(event) => menu.openFor(event.currentTarget)}
            ref={button}
            title={t('contact.identityActions', { key })}
            type="button"
          >
            <Icon name="ellipsis" size="md" />
          </button>
          <ContextMenu
            anchor={menu.anchor}
            items={[{
              kind: 'item',
              id: 'move-out',
              label: t('contact.moveOut'),
              disabled: Boolean(reason),
              disabledReason: reason,
              onSelect: () => onMoveOut(identity),
            }]}
            label={t('contact.identityActions', { key })}
            onClose={menu.close}
            returnFocusRef={button}
          />
        </>
      )}
    />
  )
}
