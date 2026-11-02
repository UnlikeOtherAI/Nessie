import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { NewsletterRecordRef, NewsletterSignup } from '@nessie/schemas'

import { ContextMenu, type ContextMenuItem } from '../../../../overlays/ContextMenu'
import { Icon } from '../../../../primitives/icons'
import { Pill } from '../../../../primitives/Pill'
import { DataTable } from '../../../../shared/DataTable'
import { formatMoment } from '../newsletter-format'
import { SIGNUP_STATE_TONE, signupName } from './signup-model'

const RowMenu = ({ onOpenRecord, onRemove, onResend, signup }: {
  onOpenRecord: (record: NewsletterRecordRef) => void
  onRemove: (signup: NewsletterSignup) => void
  onResend: (signup: NewsletterSignup) => void
  signup: NewsletterSignup
}) => {
  const { t } = useTranslation('commsNewsletter')
  const button = useRef<HTMLButtonElement | null>(null)
  const [open, setOpen] = useState(false)
  const items: ContextMenuItem[] = [
    ...(signup.state === 'pending' ? [{
      iconName: 'mail' as const, id: 'resend', kind: 'item' as const, label: t('forms.signups.resend'),
      onSelect: () => onResend(signup),
    }] : []),
    ...(signup.record ? [{
      iconName: 'person' as const, id: 'record', kind: 'item' as const, label: t('forms.signups.openRecord'),
      onSelect: () => { if (signup.record) onOpenRecord(signup.record) },
    }] : []),
    { kind: 'separator' },
    { destructive: true, iconName: 'trash', id: 'remove', kind: 'item', label: t('forms.remove.confirm'), onSelect: () => onRemove(signup) },
  ]
  return (
    <>
      <button
        aria-haspopup="menu"
        aria-label={t('table.actionsFor', { name: signupName(signup) })}
        className="inline-flex h-8 w-8 items-center justify-center rounded text-[color:var(--tx3)] hover:bg-[color:var(--main-hover)] hover:text-[color:var(--tx)]"
        onClick={(event) => { event.stopPropagation(); setOpen(true) }}
        ref={button}
        type="button"
      >
        <Icon name="ellipsis" size="sm" />
      </button>
      <ContextMenu anchor={open ? { kind: 'element', ref: button } : null} items={items}
        label={t('table.actionsFor', { name: signupName(signup) })} onClose={() => setOpen(false)} returnFocusRef={button} />
    </>
  )
}

/**
 * The people who filled the form, newest first: who, where they stand and
 * since when, when they signed up, and from where. Somebody in the list opens
 * their CRM record, where the rest of them is; somebody still to confirm can
 * be sent the email again.
 */
export const SignupsTable = ({ loading = false, onOpenRecord, onRemove, onResend, rows }: {
  loading?: boolean
  onOpenRecord: (record: NewsletterRecordRef) => void
  onRemove: (signup: NewsletterSignup) => void
  onResend: (signup: NewsletterSignup) => void
  rows: NewsletterSignup[]
}) => {
  const { i18n, t } = useTranslation('commsNewsletter')
  const locale = i18n.language
  const detail = (row: NewsletterSignup): string => {
    switch (row.state) {
      case 'pending':
        return row.confirmationSentAt
          ? t('forms.signups.detail.pending', { when: formatMoment(row.confirmationSentAt, locale) })
          : t('forms.signups.detail.pendingUnsent')
      case 'confirmed':
        return t('forms.signups.detail.confirmed', { when: formatMoment(row.confirmedAt ?? row.createdAt, locale) })
      case 'added':
        return t('forms.signups.detail.added', { when: formatMoment(row.addedAt ?? row.createdAt, locale) })
      case 'blocked':
        return t(`forms.signups.blocked.${row.blockedCode ?? 'invalid'}`)
      case 'expired':
        return t('forms.signups.detail.expired')
    }
  }
  const state = (row: NewsletterSignup) => (
    <Pill height="control" radius="chip" tone={SIGNUP_STATE_TONE[row.state]}>{t(`forms.signups.states.${row.state}`)}</Pill>
  )
  const flags = (row: NewsletterSignup): string => row.flags.map((flag) => t(`forms.signups.flags.${flag}`)).join(' · ')
  const source = (row: NewsletterSignup): string =>
    (row.source === 'hosted' ? t('forms.signups.source.hosted')
      : row.pageOrigin ? t('forms.signups.source.embedAt', { origin: row.pageOrigin }) : t('forms.signups.source.embed'))
  return (
    <DataTable
      canOpenRow={(row) => row.record !== null}
      columns={[
        {
          header: t('forms.signups.person'),
          key: 'person',
          render: (row) => (
            <div className="min-w-0">
              <div className="truncate font-medium">{signupName(row)}</div>
              {row.name ? <div className="truncate text-xs text-[color:var(--tx2)]">{row.email}</div> : null}
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
                {state(row)}
                <span>{detail(row)}</span>
                {row.flags.length > 0 ? <span className="text-[color:var(--warning-text)]">{flags(row)}</span> : null}
              </div>
            </div>
          ),
        },
        {
          header: t('forms.signups.standing'),
          hideWhenNarrow: true,
          key: 'state',
          render: (row) => (
            <div className="grid gap-1">
              <div>{state(row)}</div>
              <div className="text-xs text-[color:var(--tx3)]">{detail(row)}</div>
              {row.flags.length > 0 ? <div className="text-xs text-[color:var(--warning-text)]">{flags(row)}</div> : null}
            </div>
          ),
        },
        {
          header: t('forms.signups.signedUp'),
          hideWhenNarrow: true,
          key: 'createdAt',
          render: (row) => <span className="text-[color:var(--tx2)]">{formatMoment(row.createdAt, locale)}</span>,
        },
        {
          header: t('forms.signups.from'),
          hideWhenNarrow: true,
          key: 'source',
          render: (row) => <span className="text-[color:var(--tx2)]">{source(row)}</span>,
        },
        {
          compact: true,
          header: t('table.actions'),
          headerSrOnly: true,
          key: 'actions',
          render: (row) => <RowMenu onOpenRecord={onOpenRecord} onRemove={onRemove} onResend={onResend} signup={row} />,
          width: '1px',
        },
      ]}
      expandable={false}
      label={t('forms.signups.label')}
      loading={loading}
      onRowClick={(row) => { if (row.record) onOpenRecord(row.record) }}
      rowActionLabel={(row) => t('forms.signups.openRecordNamed', { name: signupName(row) })}
      rowKey={(row) => row.id}
      rows={rows}
    />
  )
}
