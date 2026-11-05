import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { Notice } from '../../../primitives/Notice'
import { CustomerIdentityTile } from '../CustomerIdentityTile'
import { providerName } from '../provider-names'
import { OutboxBrief } from './OutboxBrief'
import { OutboxMessageEditor } from './OutboxMessageEditor'
import { OutboxSendBackDialog } from './OutboxSendBackDialog'
import type { OutboxItem, OutboxMessage } from './outbox-model'

/** Send names its channel, so nobody presses it thinking a text is an email. */
const SEND_LABEL = { email: 'actions.sendEmail', sms: 'actions.sendSms', whatsapp: 'actions.sendWhatsapp' } as const

export type OutboxReaderActions = {
  onChange: (message: OutboxMessage) => void
  onRestore: () => void
  onSend: () => void
  onSendBack: (note: string, everyWaiting: boolean) => void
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
  justSent?: string
  onToggleBrief: () => void
  othersWaiting: number
}) => {
  const { t, i18n } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const [sendingBack, setSendingBack] = useState(false)
  const when = (at: string) => formatRelativeTime(at, i18n.language)
  const title = item.recipient.business ?? item.recipient.name
  const waiting = item.status === 'to_review'
  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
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
      <div className="min-h-0 flex-1 overflow-y-auto">
        {justSent || !waiting || item.sentBack ? (
          <div className="flex flex-col gap-2 px-[var(--page-gutter)] pt-3">
            {justSent ? (
              <Notice role="status" size="sm" tone="success">{t('notice.justSent', { name: justSent, next: title })}</Notice>
            ) : null}
            {waiting && item.sentBack ? (
              <Notice size="sm" tone="info">
                {t('notice.rewritten', { agent: item.agent.name })}
                <span className="mt-1 block italic">“{item.sentBack.note}”</span>
              </Notice>
            ) : null}
            {item.status === 'with_agent' && item.sentBack ? (
              <Notice size="sm" tone="info">
                {t('notice.withAgent', { agent: item.agent.name, by: item.sentBack.by, time: when(item.sentBack.at) })}
                <span className="mt-1 block italic">“{item.sentBack.note}”</span>
              </Notice>
            ) : null}
            {item.status === 'sent' && item.sent ? (
              <Notice size="sm" tone="success">
                {t('notice.sent', { by: item.sent.by, time: when(item.sent.at) })}{' '}
                <Link className="font-semibold underline" to={item.sent.conversationHref}>{t('notice.openConversation')}</Link>
              </Notice>
            ) : null}
            {item.status === 'skipped' && item.skipped ? (
              <Notice size="sm" tone="neutral">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>{t('notice.skipped', { by: item.skipped.by, time: when(item.skipped.at) })}</span>
                  <button className="admin-button admin-button-secondary admin-button-compact" onClick={actions.onRestore} type="button">
                    {t('actions.restore')}
                  </button>
                </span>
              </Notice>
            ) : null}
          </div>
        ) : null}
        <OutboxBrief item={item} onToggle={onToggleBrief} open={briefOpen} />
        <OutboxMessageEditor editable={waiting} item={item} onChange={actions.onChange} />
      </div>
      {waiting ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[color:var(--sep)] bg-[color:var(--panel)] px-[var(--page-gutter)] py-3">
          <button className="admin-button admin-button-secondary" onClick={actions.onSkip} type="button">
            {t('actions.skip')}
          </button>
          <button className="admin-button admin-button-secondary" onClick={() => setSendingBack(true)} type="button">
            {t('actions.sendBack')}
          </button>
          <span className="flex-1" />
          <button className="admin-button admin-button-primary" onClick={actions.onSend} type="button">
            {t(SEND_LABEL[item.channel])}
          </button>
        </div>
      ) : null}
      {sendingBack ? (
        <OutboxSendBackDialog
          agentName={item.agent.name}
          onClose={() => setSendingBack(false)}
          onSendBack={(note, everyWaiting) => {
            setSendingBack(false)
            actions.onSendBack(note, everyWaiting)
          }}
          othersWaiting={othersWaiting}
        />
      ) : null}
    </section>
  )
}
