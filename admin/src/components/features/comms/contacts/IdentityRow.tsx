import type { CommsContactIdentity } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'
import type { TFunction } from 'i18next'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { useAssignContactIdentity } from '../../../../facades/comms-contacts/assignment'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { ContextMenu } from '../../../overlays/ContextMenu'
import { useContextMenu } from '../../../overlays/useContextMenu'
import { Icon } from '../../../primitives/icons'
import { Row } from '../../../shared/RowList'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { channelKey } from './contact-presentation'
import { crmRecordPath } from '../../../../facades/comms-crm/records'

/** Where an email or number is linked, in the words every surface uses: "Linked to Casey Morgan". */
export const identityLinkLabel = (t: TFunction<'commsCrm'>, identity: CommsContactIdentity): string => {
  const assignment = identity.assignment
  if (!assignment) return t('assignment.unassigned')
  if (assignment.status === 'restricted') return t('assignment.restricted')
  if (assignment.status === 'unavailable' || !assignment.label) return t('assignment.unavailable')
  return t('assignment.linkedTo', { name: assignment.label })
}

/** The record page a linked email or number points at. */
export const identityRecordPath = (identity: CommsContactIdentity, teamId: string): string | null => {
  const assignment = identity.assignment
  if (assignment?.status !== 'ready') return null
  return crmRecordPath({ provider: assignment.provider, teamId,
    kind: assignment.kind === 'person' ? 'contacts' : assignment.kind === 'business' ? 'businesses' : 'objects',
    objectId: assignment.objectId }, assignment.recordId)
}

/**
 * One way a person reached us (surfaces.md §3.2): the channel's mark, the name
 * that channel gave beside its key, the accounts it came through and when,
 * and the CRM record this one email or number is linked to. Link or Change
 * opens the link dialog; Unlink sits in the row's menu and acts at once,
 * because linking again undoes it. Identities are created by traffic. On the
 * person page every row is that person's, so the row neither names the record
 * nor offers to move the address between contacts.
 */
export const IdentityRow = ({
  contactId, identity, linkStanding, onAssign, onMoveOut, only = false, revision, showLink = true, standing, teamId,
}: {
  contactId: string
  identity: CommsContactIdentity
  /** Why the reader may not link this address, when they may not. */
  linkStanding: string | undefined
  onAssign: (identity: CommsContactIdentity) => void
  /** Move to a new contact; absent where contacts are not what the page is about. */
  onMoveOut?: (identity: CommsContactIdentity) => void
  /** The contact's only identity cannot leave it. */
  only?: boolean
  /** Whether the row names the record it is linked to. */
  showLink?: boolean
  /** The contact revision this row was read at; Unlink is refused if it moved on. */
  revision: number
  /** Why the reader may not move this address out, when they may not. */
  standing: string | undefined
  teamId: string
}) => {
  const { t, i18n } = useTranslation('commsCrm')
  const menu = useContextMenu()
  const button = useRef<HTMLButtonElement | null>(null)
  const unlink = useAssignContactIdentity(contactId, identity.id)
  const [failure, setFailure] = useState('')
  const key = channelKey(identity)
  const firstSeen = new Date(identity.firstSeenAt).toLocaleDateString(i18n.language, { dateStyle: 'medium' })
  const reason = standing ?? (only ? t('contact.lastIdentity') : undefined)
  const assignment = identity.assignment
  const linkLabel = identityLinkLabel(t, identity)
  const recordPath = identityRecordPath(identity, teamId)
  const seen = t('contact.seen', {
    first: firstSeen, last: formatRelativeTime(identity.lastSeenAt, i18n.language),
  })
  const via = identity.endpoints.length
    ? t('contact.via', { endpoints: identity.endpoints.map((endpoint) => endpoint.label).join(', ') })
    : null
  const removeLink = async () => {
    if (!assignment) return
    setFailure('')
    try {
      await unlink.mutateAsync({
        requestId: crypto.randomUUID(),
        expectedRevision: revision,
        expectedTarget: { kind: assignment.kind, provider: assignment.provider,
          objectId: assignment.objectId, recordId: assignment.recordId },
        target: null,
      })
    } catch (cause) {
      setFailure(cause instanceof ApiClientError && cause.status === 409
        ? t('assignment.changedElsewhere') : t('assignment.unlinkFailed'))
    }
  }
  const items = [
    ...(assignment ? [{
      kind: 'item' as const,
      id: 'unlink',
      label: t('assignment.unlink'),
      disabled: Boolean(linkStanding) || unlink.isPending,
      disabledReason: linkStanding,
      onSelect: () => void removeLink(),
    }] : []),
    ...(onMoveOut ? [{
      kind: 'item' as const,
      id: 'move-out',
      label: t('contact.moveOut'),
      disabled: Boolean(reason),
      disabledReason: reason,
      onSelect: () => onMoveOut(identity),
    }] : []),
  ]
  return (
    <Row
      leading={<CommsProviderMark provider={identity.provider} size={16} />}
      subtitle={<span className="block">
        {!showLink ? null : recordPath ? (
          <Link className="block whitespace-normal text-[color:var(--link)] hover:underline" to={recordPath}>
            {linkLabel}
          </Link>
        ) : <span className="block whitespace-normal">{linkLabel}</span>}
        <span className="block whitespace-normal break-words">{[via, seen].filter(Boolean).join(' · ')}</span>
        {failure ? <span className="block whitespace-normal text-[color:var(--danger-text)]" role="alert">
          {failure}
        </span> : null}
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
            disabled={Boolean(linkStanding) || unlink.isPending} onClick={() => onAssign(identity)} title={linkStanding}
            type="button">
            {t(assignment ? 'assignment.change' : 'assignment.assign')}
          </button>
          {items.length ? (
            <>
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
                items={items}
                label={t('contact.identityActions', { key })}
                onClose={menu.close}
                returnFocusRef={button}
              />
            </>
          ) : null}
        </>
      )}
    />
  )
}
