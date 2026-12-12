import { appDocumentPath } from '../../../lib/team-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useRef, useState } from 'react'
import { Ellipsis, Languages, UserRound } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { QueryState } from '../../shared/QueryState'
import { useCommsConversation, useCommsEndpoints } from '../../../facades/comms/hooks'
import { useNow } from '../../../hooks/useNow'
import { formatRelativeTime } from '../../../i18n/formatters'
import { useToasts } from '../../../providers/ToastProvider'
import { CommsAgentLine } from './CommsAgentLine'
import { CommsAssigneePicker } from './CommsAssigneePicker'
import { CommsConversationComposer } from './CommsConversationComposer'
import { CommsStateControl } from './CommsStateControl'
import { CommsTimeline } from './CommsTimeline'
import { customerLastActiveAt } from './customer-activity'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { formatWaitShort } from './inbox-format'
import { OutboxConversationChip } from './outbox/OutboxConversationChip'
import { OutreachConversationChip } from './outreach/OutreachConversationChip'
import { ConversationTicketDialog } from './tickets/ConversationTicketDialog'
import { ConversationTicketsChip } from './tickets/ConversationTicketsChip'
import { customerName, providerName } from '../../../facades/comms/provider-names'
import { useUpdateConversationTranslation } from '../../../facades/comms/translation'

/**
 * The open conversation (docs/plans/2026-09-28-comms/inbox.md §3): one header
 * row — who, where they wrote from, the matter and its state, who holds it,
 * Resolve, the customer's details and the rest — the channel's agent line
 * when an agent answers, the outreach batch the conversation came from when
 * one did, then the timeline and the reply card.
 */
export const CommsReader = ({ id }: { id: string }) => {
  const { t, i18n } = useTranslation('comms')
  const { pathname, search } = useLocation()
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const detail = useCommsConversation(id)
  const endpoints = useCommsEndpoints()
  const conversation = detail.data?.conversation
  const translation = detail.data?.translation
  const updateTranslation = useUpdateConversationTranslation(id)
  const moreMenu = useContextMenu()
  const moreButton = useRef<HTMLButtonElement | null>(null)
  const now = useNow(60_000)
  const [actionError, setActionError] = useState('')
  // The ticket being created from this conversation, around one message or the whole of it.
  const [ticket, setTicket] = useState<{ anchorMessageId?: string } | null>(null)
  const conversationPath = `/comms/conversations/${encodeURIComponent(id)}`
  // The page decides whether the details sit beside the reader or take the
  // screen; this control only says which address the reader is at.
  const detailsOpen = pathname.endsWith('/client')
  // A Facebook or Instagram customer Meta could not name reads as where they
  // wrote from, never as a Page-scoped id.
  const name = conversation ? customerName(t, conversation.provider, conversation.customerLabel) : ''
  const topic = conversation?.topic.trim() ?? ''
  const channel = endpoints.data?.endpoints
    .find((endpoint) => endpoint.id === conversation?.endpointId)?.label ?? t('queue.accountUnavailable')
  const lastActive = detail.data ? customerLastActiveAt(detail.data) : null
  const toggleTranslation = async () => {
    if (!translation?.targetLanguage) return
    setActionError('')
    try {
      await updateTranslation.mutateAsync({
        mode: translation.active ? 'original' : 'translate',
        targetLanguage: translation.targetLanguage,
      })
    } catch {
      setActionError(t('translation.changeFailed'))
    }
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">
      <QueryState
        errorLabel={t('reader.error')}
        loadingLabel={t('reader.loading')}
        query={detail}
      >
        {() => conversation ? (
          <>
            <div className="comms-reader-header shrink-0 border-b border-[color:var(--sep)]">
              <div className="flex h-14 items-center gap-2 px-[var(--page-gutter)]">
                <CustomerIdentityTile
                  name={name}
                  pictureUrl={conversation.pictureUrl}
                  seed={conversation.customerSeed}
                  size={32}
                />
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-sm font-semibold text-[color:var(--tx)]">{name}</h2>
                  <div className="truncate text-xs text-[color:var(--tx3)]" data-testid="reader-via">
                    {[
                      t('reader.via', { provider: providerName(t, conversation.provider), channel }),
                      // Second, so a narrow header still says whether the customer is around.
                      lastActive
                        ? t('reader.lastActive', { time: formatRelativeTime(lastActive, i18n.language) }) : null,
                      topic && topic !== name ? topic : null,
                      t(`states.${conversation.state}`),
                      conversation.oldestNeedsReplyAt
                        ? t('reader.waitingFor', {
                          wait: formatWaitShort(conversation.oldestNeedsReplyAt, now, i18n.language),
                        }) : null,
                    ].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <CommsAssigneePicker conversation={conversation} onError={setActionError} />
                <CommsStateControl conversation={conversation} onError={setActionError} />
                {translation?.available ? (
                  <button
                    aria-label={translation.active
                      ? t('translation.showOriginalConversation') : t('translation.translateConversation')}
                    aria-pressed={translation.active}
                    className="comms-icon-button"
                    disabled={updateTranslation.isPending}
                    onClick={() => void toggleTranslation()}
                    title={translation.active
                      ? t('translation.showOriginalConversation') : t('translation.translateConversation')}
                    type="button"
                  >
                    <Languages aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                  </button>
                ) : null}
                <button
                  aria-label={t('reader.customerDetails')}
                  aria-pressed={detailsOpen}
                  className="comms-icon-button"
                  onClick={() => void navigate(`${conversationPath}${detailsOpen ? '' : '/client'}${search}`)}
                  title={t('reader.customerDetails')}
                  type="button"
                >
                  <UserRound aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                </button>
                <button
                  aria-expanded={moreMenu.anchor !== null}
                  aria-haspopup="menu"
                  aria-label={t('reader.more')}
                  className="comms-icon-button"
                  onClick={(event) => moreMenu.openFor(event.currentTarget)}
                  ref={moreButton}
                  title={t('reader.more')}
                  type="button"
                >
                  <Ellipsis aria-hidden="true" className="h-4 w-4" strokeWidth={2} />
                </button>
                <ContextMenu
                  anchor={moreMenu.anchor}
                  items={[
                    ...(conversation.permissions.canNote ? [{
                      kind: 'item' as const, id: 'create-ticket', label: t('tickets.create'),
                      onSelect: () => setTicket({}),
                    }] : []),
                    {
                      kind: 'item' as const, id: 'copy-link', label: t('reader.copyLink'),
                      onSelect: () => {
                        void navigator.clipboard?.writeText(`${window.location.origin}${appDocumentPath(conversationPath)}`)
                        pushToast({ body: '', title: t('reader.linkCopied') })
                      },
                    },
                  ]}
                  label={t('reader.more')}
                  onClose={moreMenu.close}
                  returnFocusRef={moreButton}
                />
              </div>
              {actionError ? (
                <p role="alert" className="px-[var(--page-gutter)] pb-2 text-sm text-[color:var(--danger-text)]">
                  {actionError}
                </p>
              ) : null}
              <div className="px-[var(--page-gutter)] empty:hidden"><CommsAgentLine conversation={conversation} /></div>
              <div className="px-[var(--page-gutter)] empty:hidden">
                <OutreachConversationChip conversationId={conversation.id} />
              </div>
              <div className="px-[var(--page-gutter)] empty:hidden">
                <OutboxConversationChip conversationId={conversation.id} />
              </div>
              <div className="px-[var(--page-gutter)] empty:hidden">
                <ConversationTicketsChip conversationId={conversation.id} />
              </div>
            </div>
            <CommsTimeline
              conversation={conversation}
              latestMessages={detail.data?.messages ?? []}
              nextMessagesCursor={detail.data?.nextMessagesCursor}
              onCreateTicket={conversation.permissions.canNote
                ? (messageId) => setTicket({ anchorMessageId: messageId }) : undefined}
              translation={detail.data?.translation}
            />
            {ticket ? (
              <ConversationTicketDialog
                anchorMessageId={ticket.anchorMessageId}
                clientName={name}
                conversationId={conversation.id}
                key={ticket.anchorMessageId ?? 'conversation'}
                onClose={() => setTicket(null)}
                open
              />
            ) : null}
            <CommsConversationComposer key={conversation.id}
              clientLanguagePolicy={detail.data?.clientLanguagePolicy ?? null}
              conversation={conversation} messages={detail.data?.messages ?? []}
              translation={detail.data?.translation} />
          </>
        ) : null}
      </QueryState>
    </section>
  )
}
