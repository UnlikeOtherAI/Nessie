import { useTranslation } from 'react-i18next'
import type {
  CommsConversationDetail, CommsConversationRecord, CommsConversationServiceRequest, CommsCrmSuggestion, CommsMessage,
} from '@nessie/schemas'

import { Link } from 'react-router-dom'
import { outboxItemPath } from '../../../facades/comms/outbox-model'
import { Pill } from '../../primitives/Pill'
import { UserAvatar } from '../../shared/UserAvatar'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { CommsMessageBubble } from './CommsMessageBubble'
import { CommsCrmSuggestionCard } from './CommsCrmSuggestionCard'
import { CommsServiceRequestLines } from './CommsServiceRequestLines'
import { CommsRecordLines } from './CommsRecordLines'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { timeLabel } from './inbox-format'
import { customerName, isMetaProvider, providerName } from '../../../facades/comms/provider-names'

type Conversation = CommsConversationDetail['conversation']

/**
 * One author's run of messages (docs/plans/2026-09-28-comms/inbox.md §4): the
 * customer's on the left with their picture beside the last bubble, the
 * team's on the right with the author's, and internal notes as one tinted
 * card between them. The meta line is drawn once for the run: a message sent
 * from Meta's own apps says so, an agent's carries its pill, and a customer
 * Meta could not name reads as where they wrote from.
 */
export const CommsMessageGroup = ({ conversation, messages, onDisposition, onCreateTicket, readOnly = false,
  serviceRequestsByMessage, recordsByMessage, flaggedMessageIds, suggestionsByMessage, translation, showMeta = true,
  showAvatar = true }: {
  showMeta?: boolean
  showAvatar?: boolean
  readOnly?: boolean
  conversation: Conversation
  messages: CommsMessage[]
  onDisposition: (message: CommsMessage) => void
  onCreateTicket?: (messageId: string) => void
  suggestionsByMessage?: Map<string, CommsCrmSuggestion[]>
  /** The service requests each customer message led to. */
  serviceRequestsByMessage?: Map<string, CommsConversationServiceRequest[]>
  /** What the agent recorded for each customer message (docs/standards/clients-records.md). */
  recordsByMessage?: Map<string, CommsConversationRecord[]>
  /** Customer messages whose screening found something other than an ordinary message. */
  flaggedMessageIds?: ReadonlySet<string>
  translation?: CommsConversationDetail['translation']
}) => {
  const { t, i18n } = useTranslation('comms')
  const { t: outbox } = useTranslation('commsOutbox')
  const { token } = useAuthSession()
  const first = messages[0]!
  const provider = conversation.streams.find((stream) => stream.id === first.streamId)?.provider
    ?? conversation.provider
  const authorName = first.authorKind === 'provider'
    ? t('messages.sentFrom', { provider: providerName(t, provider) })
    : first.authorLabel
      || (first.kind === 'inbound'
        ? (isMetaProvider(provider) ? customerName(t, provider, null) : conversation.customerLabel)
        : '')
      || t('messages.unknownAuthor')
  const time = timeLabel(first.occurredAt, i18n.language)
  const hasSuggestions = messages.some((message) =>
    (suggestionsByMessage?.get(message.id)?.length ?? 0) > 0)
  const bubbles = messages.map((message) => (
    <div className="grid min-w-0 gap-2" key={message.id}>
      <CommsMessageBubble
        canUpdateState={!readOnly && conversation.permissions.canUpdateState}
        message={message}
        onDisposition={onDisposition}
        onCreateTicket={readOnly ? undefined : onCreateTicket}
        provider={conversation.streams.find((stream) => stream.id === message.streamId)?.provider ?? provider}
        conversationId={conversation.id}
        translation={translation}
      />
      {message.kind === 'outbound' && message.outboxItemId && (
        <Link className="comms-text-button text-xs" to={outboxItemPath(message.outboxItemId, { view: 'sent' })}>
          {outbox('followup.openSent')}
        </Link>
      )}
      {!readOnly && suggestionsByMessage?.get(message.id)?.length ? (
        <CommsCrmSuggestionCard contact={conversation.contact} conversationId={conversation.id}
          suggestions={suggestionsByMessage.get(message.id) ?? []} />
      ) : null}
      {!readOnly && serviceRequestsByMessage?.get(message.id)?.length ? (
        <CommsServiceRequestLines requests={serviceRequestsByMessage.get(message.id) ?? []} />
      ) : null}
      {!readOnly && (recordsByMessage?.get(message.id)?.length || flaggedMessageIds?.has(message.id)) ? (
        <CommsRecordLines conversationId={conversation.id} flagged={flaggedMessageIds?.has(message.id) ?? false}
          records={recordsByMessage?.get(message.id) ?? []} />
      ) : null}
    </div>
  ))
  if (first.kind === 'note') {
    return (
      <div className="flex justify-center">
        <section aria-label={t('messages.note')} className="comms-note">
          {showMeta ? <div className="comms-note-label">{t('timeline.noteLabel', { author: authorName, time })}</div> : null}
          {bubbles}
        </section>
      </div>
    )
  }
  const inbound = first.kind === 'inbound'
  // A stream that reached a contact wears that contact's face, as the row and
  // the header do; one without an identity keeps its address's.
  const stream = conversation.streams.find((item) => item.id === first.streamId)
  const customerSeed = !stream || stream.identityId ? conversation.customerSeed : stream.customerAddress
  return (
    <div
      className={`flex items-end gap-2 ${inbound ? '' : 'flex-row-reverse'}`}
      data-author-kind={first.authorKind ?? undefined}
    >
      <span className="mb-0.5 shrink-0" style={{ visibility: showAvatar ? undefined : 'hidden' }} aria-hidden={!showAvatar}>
        {inbound ? (
          <CustomerIdentityTile name={authorName} pictureUrl={conversation.pictureUrl} seed={customerSeed} size={28} />
        ) : (
          <UserAvatar displayName={authorName} size={28} token={token} userId={first.authorUserId ?? undefined} />
        )}
      </span>
      <div className={`flex min-w-0 ${hasSuggestions ? 'max-w-[88%]' : 'max-w-[72%]'} flex-col gap-1 ${inbound ? 'items-start' : 'items-end'}`}>
        {showMeta ? <div className="comms-message-meta">
          <span className="min-w-0 truncate">{authorName}</span>
          {first.authorKind === 'agent' ? (
            <Pill radius="chip" size="sm" uppercase={false}>{t('messages.agent')}</Pill>
          ) : null}
          <span aria-hidden="true">·</span>
          <time dateTime={first.occurredAt}>{time}</time>
        </div> : null}
        {bubbles}
      </div>
    </div>
  )
}
