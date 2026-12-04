import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { Notice } from '../../../primitives/Notice'
import type { EmailComposerMedia } from '../../../shared/email-composer/EmailComposer'
import { useEmailMediaCheck } from '../../../shared/email-composer/use-email-media-check'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { LifecycleStagePill } from '../LifecycleStagePill'
import { formatMoment } from '../newsletter/newsletter-format'
import { providerName } from '../../../../facades/comms/provider-names'
import { OutboxMessageEditor } from './OutboxMessageEditor'
import { OutboxReasoning } from './OutboxReasoning'
import { OutboxRevisionHistory, SavedWords } from './OutboxRevisionHistory'
import { OutboxScheduleDialog } from './OutboxScheduleDialog'
import { OutboxSendBackDialog } from './OutboxSendBackDialog'
import {
  outboxAddressFields, outboxConversationPath, outboxDeliveryName, outboxSelectedSender, outboxSuggestedTime,
  type OutboxEmailSender, type OutboxItem, type OutboxMessage,
} from '../../../../facades/comms/outbox-model'

/** Send names its channel, so nobody presses it thinking a text is an email. */
const SEND_LABEL = { email: 'actions.sendEmail', sms: 'actions.sendSms', apple_business: 'actions.sendNow' } as const

export type OutboxReaderActions = {
  conflict?: { message: OutboxMessage; reapply?: () => void; discard: () => void }
  onChange: (message: OutboxMessage) => void
  onRestore: () => void
  /** Answers whether it was scheduled, so the dialog closes only then. */
  onSchedule: (sendAt: string) => Promise<boolean>
  onSend: () => void
  /** Answers whether the note went, so the dialog closes only then. */
  onSendBack: (note: string, everyWaiting: boolean) => Promise<boolean>
  onSkip: () => void
  onUnschedule: () => void
}

/**
 * One prepared message, read the way the Inbox reads a conversation: who it
 * is to and how it goes in the header; then the message itself, addressed;
 * then why — the agent's reason, what it found and the evidence, each folding
 * on its own; then the answers, with Send last and strongest so a reviewer working down a list
 * presses the same place every time. A scheduled message says when it goes
 * and can be sent now or taken back; an answered one says what happened.
 */
export const OutboxReader = ({
  actions, busy = false, item, justSent, media, now, othersWaiting, problem, sendError, senders, signature,
}: {
  /** The company signature the email will leave with, drawn under its body while it waits. */
  signature?: ReactNode
  actions: OutboxReaderActions
  /** An answer is on its way; the buttons wait for it. */
  busy?: boolean
  item: OutboxItem
  /** The person the previous message just went to, said once on the next one. */
  justSent?: string
  media?: EmailComposerMedia
  now: number
  othersWaiting: number
  /** Why the last answer was refused. */
  problem?: string
  sendError?: unknown
  senders?: readonly OutboxEmailSender[]
}) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const [dialog, setDialog] = useState<'schedule' | 'sendBack' | null>(null)
  const when = (at: string) => formatRelativeTime(at, i18n.language)
  const moment = (at: string) => formatMoment(at, i18n.language)
  const someone = (by: string | null) => by ?? t('notice.someone')
  const title = item.recipient.business ?? item.recipient.name
  const waiting = item.status === 'to_review'
  const email = item.channel === 'email'
  const sender = email ? outboxSelectedSender(item, senders) : undefined
  const canSend = email && senders && item.agent ? Boolean(sender) : item.canSend
  const addressing = waiting && email ? outboxAddressFields(item) : undefined
  const invalidAddresses = addressing?.invalidTo || addressing?.invalidCc
  // What the reader may do comes from the server per item; a control they cannot use is not drawn.
  const answering = (waiting || item.status === 'scheduled') && item.canChange && !actions.conflict
  const mediaReview = useEmailMediaCheck(email && answering ? media?.check : undefined, item.message.body, sendError)
  const sendDisabled = busy || invalidAddresses || mediaReview.blocked || Boolean(item.staleFollowupConversationId)
  const suggested = waiting ? outboxSuggestedTime(item, now) : null
  const answer = async (run: () => Promise<boolean>) => {
    if (await run()) setDialog(null)
  }
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <div className="comms-reader-header shrink-0 border-b border-[color:var(--sep)]">
        <div className="flex min-h-14 items-center gap-2 px-[var(--page-gutter)] py-2">
          <CustomerIdentityTile name={title} seed={item.recipient.seed} size={32} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-2">
              <h2 className="truncate text-sm font-semibold text-[color:var(--tx)]">{title}</h2>
              {item.lifecycleStage && <LifecycleStagePill stage={item.lifecycleStage} />}
            </div>
            <div className="truncate text-xs text-[color:var(--tx3)]">
              {item.agent ? t('reader.via', { agent: item.agent.name, channel: providerName(comms, item.channel),
                time: when(item.preparedAt) }) : t('followup.prepared', { channel: providerName(comms, item.channel),
                time: when(item.preparedAt) })}
            </div>
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-2 px-[var(--page-gutter)] pt-3 empty:hidden">
          {!item.canChange ? <Notice size="sm" tone="neutral">{t('notice.readOnly')}</Notice> : null}
          {justSent ? (
            <Notice role="status" size="sm" tone="success">{t('notice.justSent', { name: justSent, next: title })}</Notice>
          ) : null}
          {problem && !dialog ? <Notice role="alert" size="sm" tone="danger">{problem}</Notice> : null}
          {item.staleFollowupConversationId && (
            <Notice size="sm" tone="info" role="status">
              {t('followup.stale')}{' '}
              <Link className="font-semibold underline" to={outboxConversationPath(item.staleFollowupConversationId)}>
                {t('notice.openConversation')}
              </Link>
            </Notice>
          )}
          {waiting && item.failure && !problem ? (
            <Notice size="sm" tone="danger">
              {t('notice.notSent', { time: when(item.failure.at) })}{' '}
              {item.failure.code === 'media' && mediaReview.blocked ? null : t(`failure.${item.failure.code}`)}
            </Notice>
          ) : null}
          {waiting && item.agent && item.rewritten && item.sentBack ? (
            <Notice size="sm" tone="info">
              {t('notice.rewritten', { agent: item.agent.name })}
              <span className="mt-1 block italic">“{item.sentBack.note}”</span>
            </Notice>
          ) : null}
          {suggested && item.agent ? (
            <Notice size="sm" tone="info">{t('notice.suggested', { agent: item.agent.name, when: moment(suggested) })}</Notice>
          ) : null}
          {item.status === 'with_agent' && item.agent && item.sentBack ? (
            <Notice size="sm" tone="info">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{t('notice.withAgent', { agent: item.agent.name, by: someone(item.sentBack.by),
                  time: when(item.sentBack.at) })}</span>
                {item.canChange ? (
                  <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
                    onClick={actions.onRestore} type="button">{t('actions.takeBack')}</button>
                ) : null}
              </span>
              <span className="mt-1 block italic">“{item.sentBack.note}”</span>
            </Notice>
          ) : null}
          {item.status === 'scheduled' && item.scheduled ? (
            <Notice size="sm" tone="info">
              {/* Only someone who may change it is told to cancel the schedule. */}
              {item.canChange
                ? t('notice.scheduled', { by: someone(item.scheduled.by), when: moment(item.scheduled.at) })
                : t('notice.scheduledReadOnly', { by: someone(item.scheduled.by), when: moment(item.scheduled.at) })}
            </Notice>
          ) : null}
          {item.status === 'sending' ? <Notice role="status" size="sm" tone="neutral">{t('notice.sending')}</Notice> : null}
          {item.status === 'sent' && item.sent ? (
            <Notice size="sm" tone="success">
              {t('notice.sent', { by: someone(item.sent.by), time: when(item.sent.at) })}{' '}
              {item.sent.conversationId ? (
                <Link className="font-semibold underline" to={outboxConversationPath(item.sent.conversationId)}>
                  {t('notice.openConversation')}
                </Link>
              ) : null}
            </Notice>
          ) : null}
          {item.status === 'skipped' && item.skipped ? (
            <Notice size="sm" tone="neutral">
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>{t('notice.skipped', { by: someone(item.skipped.by), time: when(item.skipped.at) })}</span>
                {item.canChange ? (
                  <button className="admin-button admin-button-secondary admin-button-compact" disabled={busy}
                    onClick={actions.onRestore} type="button">{t('actions.restore')}</button>
                ) : null}
              </span>
            </Notice>
          ) : null}
          {answering && !canSend ? (
            <Notice size="sm" tone="neutral">{t('notice.cannotSend', { from: item.from })}</Notice>
          ) : null}
        </div>
        {actions.conflict && <div className="px-[var(--page-gutter)] py-2">
          <Notice role="status" tone="info">{t('history.compare')}</Notice>
          <h3 className="mt-2 font-semibold">{t('history.local')}</h3>
          <SavedWords message={actions.conflict.message} />
          <div className="flex flex-wrap gap-2">
            {actions.conflict.reapply && <button className="admin-button admin-button-secondary"
              onClick={actions.conflict.reapply} type="button">{t('history.reapply')}</button>}
            <button className="admin-button admin-button-secondary" onClick={actions.conflict.discard} type="button">
              {t('history.discard')}
            </button>
          </div>
        </div>}
        <OutboxMessageEditor disabled={busy} editable={waiting && item.canChange && !actions.conflict} item={item}
          media={media}
          mediaReview={answering ? mediaReview : undefined}
          onChange={actions.onChange} senders={senders}
          signature={waiting || item.status === 'scheduled' ? signature : undefined} />
        {((item.contentVersion ?? 1) > 1 || item.status === 'sent' || item.status === 'sending'
          || item.status === 'scheduled') && <OutboxRevisionHistory key={item.id} item={item} />}
        <OutboxReasoning item={item} />
      </div>
      {answering ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-[var(--page-gutter)] py-3">
          {waiting ? (
            <>
              <button className="admin-button admin-button-secondary" disabled={busy} onClick={actions.onSkip} type="button">
                {t('actions.skip')}
              </button>
              {/* The answer a reviewer reaches for when the words are nearly right: above Skip, below Send. */}
              {item.agent && <button className="admin-button admin-button-tinted" disabled={busy} onClick={() => setDialog('sendBack')}
                type="button">
                {t('actions.sendBack')}
              </button>}
            </>
          ) : (
            <button className="admin-button admin-button-secondary" disabled={busy} onClick={actions.onUnschedule}
              type="button">
              {t('actions.unschedule')}
            </button>
          )}
          <span className="flex-1" />
          {canSend && waiting ? (
            <button className="admin-button admin-button-secondary" disabled={sendDisabled}
              onClick={() => setDialog('schedule')}
              type="button">
              {t('actions.schedule')}
            </button>
          ) : null}
          {canSend ? (
            <button className="admin-button admin-button-primary" disabled={sendDisabled}
              onClick={actions.onSend} type="button">
              {item.status === 'scheduled' ? t('actions.sendNow') : t(SEND_LABEL[item.channel])}
            </button>
          ) : null}
        </div>
      ) : null}
      {dialog === 'sendBack' && item.agent && !actions.conflict ? (
        <OutboxSendBackDialog
          agentName={item.agent.name}
          busy={busy}
          onClose={() => setDialog(null)}
          onSendBack={(note, everyWaiting) => void answer(() => actions.onSendBack(note, everyWaiting))}
          othersWaiting={othersWaiting}
          problem={problem}
        />
      ) : null}
      {dialog === 'schedule' && !item.staleFollowupConversationId && !actions.conflict ? (
        <OutboxScheduleDialog
          busy={busy}
          from={email ? sender?.address ?? item.from : undefined}
          initial={suggested}
          name={outboxDeliveryName(item)}
          now={now}
          onClose={() => setDialog(null)}
          onSchedule={(sendAt) => { if (!sendDisabled) void answer(() => actions.onSchedule(sendAt)) }}
          problem={problem}
        />
      ) : null}
    </section>
  )
}
