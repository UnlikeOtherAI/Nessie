import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../../primitives/Switch'
import { Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { EmailComposer } from '../../../shared/email-composer/EmailComposer'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { messageEdited, SMS_SEGMENT, type OutboxItem, type OutboxMessage } from './outbox-model'

/**
 * The message itself, as it will leave. An email is the shared email composer
 * — who it goes to and from, the subject, the body and the signature the
 * person pressing Send signs with — and a text is its words with how many
 * characters they take. While the item waits it is edited in place — no
 * separate edit mode, because a reviewer fixing a pub's name should not press
 * anything first — and a changed message says so and offers the agent's
 * version back. Once answered it is read-only.
 */
export const OutboxMessageEditor = ({ editable, item, onChange, signature }: {
  editable: boolean
  item: OutboxItem
  onChange: (message: OutboxMessage) => void
  /** The signature the person pressing Send signs with (`OutboxSignature`). */
  signature?: ReactNode
}) => {
  const { t } = useTranslation('commsOutbox')
  const email = item.channel === 'email'
  const edited = editable && messageEdited(item)
  const who = [item.recipient.name, item.recipient.role].filter(Boolean).join(', ')
  return (
    <section aria-label={t('message.label')} className="px-[var(--page-gutter)] py-3">
      <div className="flex min-h-8 items-center gap-2">
        <SectionLabel as="h2" className="flex-1" size="xs">{t('message.title')}</SectionLabel>
        {edited ? (
          <>
            <span className="text-xs text-[color:var(--tx3)]">{t('message.edited')}</span>
            <button
              className="admin-button admin-button-secondary admin-button-compact"
              onClick={() => onChange({ ...item.message, ...item.agentMessage })}
              type="button"
            >
              {t('message.restore')}
            </button>
          </>
        ) : null}
        {email && item.status === 'to_review' ? (
          <span className="inline-flex items-center gap-2 text-sm text-[color:var(--tx2)]">
            {t('tracking.label')}
            <Switch checked={item.trackingAllowed !== false && item.message.trackOpens !== false}
              disabled={!editable || item.trackingAllowed === false} label={t('tracking.label')}
              onChange={(trackOpens) => onChange({ ...item.message, trackOpens })} />
          </span>
        ) : null}
        {email && item.status === 'sent' ? (
          <span className="text-xs text-[color:var(--tx2)]">
            {t(`tracking.${item.deliveryReport ?? 'sent'}`)} · {item.firstOpenedAt
              ? t('tracking.loaded', { time: new Date(item.firstOpenedAt).toLocaleString() })
              : t(item.pixelIssued ? 'tracking.pending' : 'tracking.off')}
          </span>
        ) : null}
      </div>
      {email && item.status === 'to_review' && item.trackingDisabledBy ? (
        <p className="text-right text-xs text-[color:var(--tx3)]">
          {item.trackingDisabledBy === 'team' ? <Link className="text-[color:var(--lnk)]" to="/comms/email-tracking">
            {t('tracking.teamOff')}
          </Link> : t('tracking.serverOff')}
        </p>
      ) : null}
      <div className="mt-2">
        {email ? (
          <OutboxEmail editable={editable} item={item} onChange={onChange} signature={signature} who={who} />
        ) : (
          <OutboxText editable={editable} item={item} onChange={onChange} who={who} />
        )}
      </div>
    </section>
  )
}

type PartProps = { editable: boolean; item: OutboxItem; onChange: (message: OutboxMessage) => void; who: string }

const recipientLine = (item: OutboxItem, who: string) =>
  `${who}${item.recipient.business ? ` · ${item.recipient.business}` : ''}`

const OutboxEmail = ({ editable, item, onChange, signature, who }: PartProps & { signature?: ReactNode }) => {
  const { t } = useTranslation('commsOutbox')
  return (
    <EmailComposer
      body={{
        label: t('message.body'),
        onChange: editable ? (body) => onChange({ ...item.message, body }) : undefined,
        value: item.message.body,
      }}
      fields={[
        { key: 'to', label: t('brief.to'), value: recipientLine(item, who), detail: item.recipient.address },
        { key: 'from', label: t('brief.from'), value: item.from },
        { key: 'subject', label: t('message.subject'), value: item.message.subject ?? '',
          onChange: editable ? (subject) => onChange({ ...item.message, subject }) : undefined },
      ]}
      signature={signature}
      testId="outbox-email"
    />
  )
}

const OutboxText = ({ editable, item, onChange, who }: PartProps) => {
  const { t } = useTranslation('commsOutbox')
  const characters = item.message.body.length
  return (
    <>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-[color:var(--tx3)]">{t('brief.to')}</dt>
        <dd className="min-w-0 text-[color:var(--tx)]">
          {recipientLine(item, who)}
          <span className="block truncate text-xs text-[color:var(--tx3)]">{item.recipient.address}</span>
        </dd>
        <dt className="text-[color:var(--tx3)]">{t('brief.from')}</dt>
        <dd className="min-w-0 truncate text-[color:var(--tx)]">{item.from}</dd>
      </dl>
      {editable ? (
        <div className="mt-3 flex flex-col gap-2">
          <FormField label={t('message.body')}>
            <Textarea
              className="leading-6"
              onChange={(event) => onChange({ ...item.message, body: event.target.value })}
              rows={5}
              value={item.message.body}
            />
          </FormField>
          <span className="text-right text-xs tabular-nums text-[color:var(--tx3)]">
            {t('message.smsLength', { count: characters, parts: Math.max(1, Math.ceil(characters / SMS_SEGMENT)) })}
          </span>
        </div>
      ) : (
        // An answered message is a record of what went, or would have: text, not a field that looks changeable.
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[color:var(--tx)]">{item.message.body}</p>
      )}
    </>
  )
}
