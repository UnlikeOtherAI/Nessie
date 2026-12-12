import type { ReactNode } from 'react'
import { Lock, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { OUTBOX_LIMITS } from '@nessie/schemas'

import { Button } from '../../../primitives/Button'
import { Switch } from '../../../primitives/Switch'
import { Select, Textarea } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { EmailComposer, type EmailComposerMedia } from '../../../shared/email-composer/EmailComposer'
import type { EmailMediaReview } from '../../../shared/email-composer/use-email-media-check'
import { SectionLabel } from '../../../primitives/SectionLabel'
import { useSessionTeam } from '../../../../facades/projects/hooks'
import {
  messageEdited, outboxAddressFields, outboxRecipientPerson, outboxSelectedSender, SMS_SEGMENT,
  type OutboxEmailSender, type OutboxItem, type OutboxMessage,
} from '../../../../facades/comms/outbox-model'

const useOutboxFromAudience = (item: OutboxItem, senderId: string): string | undefined => {
  const { t: tComms } = useTranslation('comms')
  const team = useSessionTeam()
  if (!item.fromAudience || senderId !== item.endpointId) return undefined
  return item.fromAudience === 'personal' ? tComms('audience.onlyYou') : tComms('audience.sharedWithTeam', { team: team?.name ?? '' })
}

const OutboxFromAudiencePill = ({ audience, label }: { audience: OutboxItem['fromAudience']; label: string }) => {
  const Icon = audience === 'personal' ? Lock : Users
  return (
    <span className="comms-audience-pill shrink-0" data-testid="outbox-from-audience">
      <Icon aria-hidden className="h-3 w-3" strokeWidth={2} />
      {label}
    </span>
  )
}

/**
 * The message itself, as it will leave. An email is the shared email composer
 * — who it goes to and from, the subject, the body and the signature the
 * person pressing Send signs with — and a text is its words with how many
 * characters they take. While the item waits it is edited in place — no
 * separate edit mode, because a reviewer fixing a pub's name should not press
 * anything first — and a changed message says so and offers the agent's
 * version back. Once answered it is read-only.
 */
export const OutboxMessageEditor = ({
  disabled = false, editable, item, media, mediaReview, onChange, senders, signature,
}: {
  disabled?: boolean
  editable: boolean
  item: OutboxItem
  media?: EmailComposerMedia
  mediaReview?: EmailMediaReview
  onChange: (message: OutboxMessage) => void
  senders?: readonly OutboxEmailSender[]
  /** The signature the person pressing Send signs with (`OutboxSignature`). */
  signature?: ReactNode
}) => {
  const { t } = useTranslation('commsOutbox')
  const email = item.channel === 'email'
  const edited = editable && messageEdited(item)
  const who = [outboxRecipientPerson(item.recipient), item.recipient.role].filter(Boolean).join(', ')
  return (
    <section aria-label={t('message.label')} className="px-[var(--page-gutter)] py-3">
      <div className="flex min-h-8 items-center gap-2">
        <SectionLabel as="h2" className="flex-1" size="xs">{t('message.title')}</SectionLabel>
        {edited ? (
          <>
            <span className="text-xs text-[color:var(--tx3)]">{t('message.edited')}</span>
            <Button compact disabled={disabled} onClick={() => onChange({ ...item.message, ...item.agentMessage })}>
              {t('message.restore')}
            </Button>
          </>
        ) : null}
        {email && item.status === 'to_review' ? (
          <span className="inline-flex items-center gap-2 text-sm text-[color:var(--tx2)]">
            {t('tracking.label')}
            <Switch checked={item.trackingAllowed !== false && item.message.trackOpens !== false}
              disabled={disabled || !editable || item.trackingAllowed === false} label={t('tracking.label')}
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
        {item.channel === 'apple_business' && item.status === 'sent' ? (
          <span className="text-xs text-[color:var(--tx2)]">{t(`tracking.${item.deliveryReport ?? 'sent'}`)}</span>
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
          <OutboxEmail disabled={disabled} editable={editable} item={item} media={media} mediaReview={mediaReview}
            onChange={onChange} senders={senders}
            signature={signature} who={who} />
        ) : (
          <OutboxText editable={editable && !disabled} item={item} onChange={onChange} who={who} />
        )}
      </div>
    </section>
  )
}

type PartProps = { editable: boolean; item: OutboxItem; onChange: (message: OutboxMessage) => void; who: string }

const recipientLine = (item: OutboxItem, who: string) =>
  [who, item.recipient.business].filter(Boolean).join(' · ')

const OutboxEmail = ({ disabled, editable, item, media, mediaReview, onChange, senders, signature, who }: PartProps & {
  disabled: boolean
  media?: EmailComposerMedia
  mediaReview?: EmailMediaReview
  senders?: readonly OutboxEmailSender[]
  signature?: ReactNode
}) => {
  const { t } = useTranslation('commsOutbox')
  const { to, cc, invalidTo, invalidCc } = outboxAddressFields(item)
  const senderId = item.message.senderEndpointId ?? item.endpointId
  const { t: comms } = useTranslation('comms')
  const sender = outboxSelectedSender(item, senders)
  const fromAudience = useOutboxFromAudience(item, senderId)
  const editAddress = (field: 'to' | 'cc') => (value: string) => onChange({ ...item.message, [field]: value })
  const addressField = {
    inputMode: 'email' as const, maxLength: OUTBOX_LIMITS.addressListCharacters, placeholder: t('message.addressList'),
  }
  // A human follow-up replies on the conversation's existing stream.
  const canAddress = editable && item.requestId !== null
  const originalRecipient = to === item.recipient.address
  return (
    <EmailComposer
      media={media}
      mediaReview={mediaReview}
      disabled={disabled}
      sharedMedia={item.status === 'sent'}
      summarizeSharing
      body={{
        label: t('message.body'),
        onChange: editable ? (body) => onChange({ ...item.message, body }) : undefined,
        value: item.message.body,
      }}
      cc={canAddress || cc ? {
        ...addressField, key: 'cc', label: t('brief.cc'), value: cc,
        onChange: canAddress ? editAddress('cc') : undefined,
        error: editable && invalidCc ? t('message.invalidAddresses') : undefined,
      } : undefined}
      fields={[
        { ...addressField, key: 'to', label: t('brief.to'),
          value: !canAddress && originalRecipient ? recipientLine(item, who) : to,
          detail: !canAddress && originalRecipient ? item.recipient.address : undefined,
          onChange: canAddress ? editAddress('to') : undefined,
          error: editable && invalidTo ? t('message.invalidAddresses') : undefined },
        { key: 'from', label: t('brief.from'), value: sender?.address ?? item.from, detail: fromAudience,
          control: canAddress && senders?.length ? (
            <div className="flex min-w-0 items-center gap-2">
              <Select aria-label={t('brief.from')} className="email-composer-input email-composer-sender"
                disabled={disabled} value={senderId}
                onChange={(event) => onChange({ ...item.message, senderEndpointId: event.target.value })}>
                {!sender ? <option disabled value={senderId}>{item.from}</option> : null}
                {senders.filter(s => !s.privateMailbox).map(({ id, address }) =>
                  <option key={id} value={id}>{address}</option>)}
                {senders.some(s => s.privateMailbox) && <optgroup label={comms('audience.onlyYou')}>
                  {senders.filter(s => s.privateMailbox).map(({ id, address }) =>
                    <option key={id} value={id}>{address}</option>)}
                </optgroup>}
              </Select>
              {fromAudience ? <OutboxFromAudiencePill audience={item.fromAudience} label={fromAudience} /> : null}
            </div>
          ) : undefined },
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
  const fromAudience = useOutboxFromAudience(item, item.endpointId)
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
        <dd className="flex min-w-0 items-center gap-2 text-[color:var(--tx)]">
          <span className="min-w-0 truncate">{item.from}</span>
          {fromAudience ? <OutboxFromAudiencePill audience={item.fromAudience} label={fromAudience} /> : null}
        </dd>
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
            {item.channel === 'sms' ? t('message.smsLength', { count: characters, parts: Math.max(1, Math.ceil(characters / SMS_SEGMENT)) }) : characters + ' / 3000'}
          </span>
        </div>
      ) : (
        // An answered message is a record of what went, or would have: text, not a field that looks changeable.
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[color:var(--tx)]">{item.message.body}</p>
      )}
    </>
  )
}
