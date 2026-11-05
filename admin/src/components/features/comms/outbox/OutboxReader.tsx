import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { revealFocusedControl } from '../../../../hooks/useFocusedOverlayControl'
import { Notice } from '../../../primitives/Notice'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { providerName } from '../provider-names'
import { BillingRecoveryNotice } from '../../billing/BillingRecoveryNotice'
import { OutboxBrief } from './OutboxBrief'
import { OutboxMessageEditor } from './OutboxMessageEditor'
import { OutboxSendBackDialog } from './OutboxSendBackDialog'
import { OutboxSentNotice } from './OutboxSentNotice'
import { messageEdited, type OutboxItem, type OutboxMessage, type OutboxJustSent } from './outbox-model'

/** Send names its channel, so nobody presses it thinking a text is an email. */
const SEND_LABEL = { email: 'actions.sendEmail', sms: 'actions.sendSms', whatsapp: 'actions.sendWhatsapp' } as const

export type OutboxReaderActions = {
  error?: string | null
  onRetryRewrite?: () => void
  busy?: boolean
  onChange: (message: OutboxMessage) => void
  onRestore: () => void
  onSend: () => void
  onSendBack: (note: string, everyWaiting: boolean) => void | Promise<boolean | void>
  onSkip: () => void
}

/**
 * One prepared message, read the way the Inbox reads a conversation: who it
 * is to and how it goes in the header; then why — the agent's reason, what it
 * found and the evidence — above the words that will be sent; then the three
 * answers, with Send last and strongest so a reviewer working down a list
 * presses the same place every time. An answered message says what happened
 * to it instead of offering answers.
 */
export const OutboxReader = ({
  actions, briefOpen, item, justSent, onToggleBrief, othersWaiting,
}: {
  actions: OutboxReaderActions
  briefOpen: boolean
  item: OutboxItem
  /** The person the previous message just went to, said once on the next one. */
  justSent?: OutboxJustSent
  onToggleBrief: () => void
  othersWaiting: number
}) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const [sendingBack, setSendingBack] = useState(false)
  const scroller = useRef<HTMLDivElement>(null)
  const when = (at: string) => Math.abs(Date.now() - Date.parse(at)) < 60_000
    ? t('justNow') : formatRelativeTime(at, i18n.language)
  const title = item.recipient.business ?? item.recipient.name
  const waiting = item.status === 'to_review'
  const inFlight = item.delivery?.state === 'sending' || item.delivery?.state === 'delivery_unknown'
  const editing = waiting && item.permissions?.canReview !== false
    && item.delivery?.state !== 'sending' && item.delivery?.state !== 'delivery_unknown'
  const edited = editing && messageEdited(item)
  useLayoutEffect(() => {
    if (edited && scroller.current) revealFocusedControl(scroller.current)
  }, [edited])
  return (
    <section aria-busy={actions.busy} className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <div className="comms-reader-header shrink-0 border-b border-[color:var(--sep)]">
        <div className="flex min-h-14 items-center gap-2 px-[var(--page-gutter)] py-2">
          <CustomerIdentityTile name={title} seed={item.recipient.seed} size={32} />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-[color:var(--tx)]">{title}</h2>
            <div className="truncate text-xs text-[color:var(--tx3)]">
              {t('reader.via', {
                agent: item.agent.name,
                channel: providerName(comms, item.channel),
                time: when(item.preparedAt),
              })}
            </div>
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" ref={scroller}>
        {item.delivery ? (
          <div className="px-[var(--page-gutter)] pt-3">
            {item.delivery.code === 'BILLING_SMS_INSUFFICIENT_CREDITS' ? <BillingRecoveryNotice sms />
              : <Notice role="status" size="sm" tone={item.delivery.state === 'failed' ? 'danger'
                : item.delivery.state === 'delivery_unknown' ? 'warning' : 'info'}>
              {t(`delivery.${item.delivery.state}`)}
              {item.delivery.conversationHref ? (
                <Link className="ml-1 font-semibold underline" to={item.delivery.conversationHref}>
                  {t('notice.openConversation')}
                </Link>
              ) : null}
            </Notice>}
          </div>
        ) : null}
        {item.rewriteFailed ? (
          <div className="px-[var(--page-gutter)] pt-3">
            <Notice tone="warning"><div className="grid gap-2">
              <p>{t('notice.rewriteFailed', { agent: item.agent.name })}</p>
              <button className="admin-button admin-button-secondary justify-self-start" disabled={actions.busy}
                onClick={actions.onRetryRewrite} type="button">{t('actions.retryRewrite', { agent: item.agent.name })}</button>
            </div>
            </Notice>
          </div>
        ) : null}
        {justSent || !waiting || (item.sentBack && !inFlight) ? (
          <div className="flex flex-col gap-2 px-[var(--page-gutter)] pt-3">
            {justSent ? (
              <OutboxSentNotice receipt={justSent} next={title} />
            ) : null}
            {waiting && item.sentBack && !inFlight ? (
              <Notice size="sm" tone="info">
                {t('notice.rewritten', { agent: item.agent.name })}
                <span className="mt-1 block italic">“{item.sentBack.note}”</span>
              </Notice>
            ) : null}
            {item.status === 'with_agent' && item.sentBack ? (
              <Notice size="sm" tone="info">
                {item.rewriteFailed ? t('notice.returnedNote') : t('notice.withAgent', { agent: item.agent.name,
                  by: item.sentBack.by || t('personUnavailable'), time: when(item.sentBack.at) })}
                <span className="mt-1 block italic">“{item.sentBack.note}”</span>
              </Notice>
            ) : null}
            {item.status === 'sent' && item.sent ? (
              <Notice size="sm" tone="success">
                {t('notice.sent', { by: item.sent.by || t('personUnavailable'), time: when(item.sent.at) })}{' '}
                {item.sent.conversationHref ? (
                  <Link className="font-semibold underline" to={item.sent.conversationHref}>{t('notice.openConversation')}</Link>
                ) : null}
              </Notice>
            ) : null}
            {item.status === 'skipped' && item.skipped ? (
              <Notice size="sm" tone="neutral">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>{t('notice.skipped', { by: item.skipped.by || t('personUnavailable'), time: when(item.skipped.at) })}</span>
                  <button className="admin-button admin-button-secondary admin-button-compact"
                    disabled={actions.busy} onClick={actions.onRestore} type="button">
                    {t('actions.restore')}
                  </button>
                </span>
              </Notice>
            ) : null}
          </div>
        ) : null}
        <OutboxBrief item={item} onToggle={onToggleBrief} open={briefOpen} />
        <OutboxMessageEditor disabled={actions.busy} editable={editing} item={item} onChange={actions.onChange} />
      </div>
      {editing ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-[var(--page-gutter)] py-3">
          <button className="admin-button admin-button-secondary" disabled={actions.busy} onClick={actions.onSkip} type="button">
            {t('actions.skip')}
          </button>
          <button className="admin-button admin-button-secondary" disabled={actions.busy}
            onClick={() => setSendingBack(true)} type="button">
            {t('actions.sendBack')}
          </button>
          <span className="flex-1" />
          <button className="admin-button admin-button-primary" disabled={actions.busy || item.permissions?.canSend === false}
            onClick={actions.onSend} type="button">
            {t(SEND_LABEL[item.channel])}
          </button>
        </div>
      ) : null}
      {waiting && item.permissions?.canSend === false ? (
        <p className="px-[var(--page-gutter)] py-2 text-xs text-[color:var(--tx3)]">{t('delivery.noSendPermission')}</p>
      ) : null}
      {sendingBack ? (
        <OutboxSendBackDialog
          itemId={item.id}
          busy={actions.busy}
          error={actions.error}
          agentName={item.agent.name}
          onClose={() => setSendingBack(false)}
          onSendBack={async (note, everyWaiting) => {
            const result = await actions.onSendBack(note, everyWaiting)
            if (result === false) return false
            setSendingBack(false)
            return true
          }}
          othersWaiting={othersWaiting}
        />
      ) : null}
    </section>
  )
}
