import { useRef, useState } from 'react'
import { Ellipsis, UserRound } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { ContextMenu } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { QueryState } from '../../shared/QueryState'
import { useCommsConversation } from '../../../facades/comms/hooks'
import { useNow } from '../../../hooks/useNow'
import { useToasts } from '../../../providers/ToastProvider'
import { CommsAssigneePicker } from './CommsAssigneePicker'
import { CommsConversationComposer } from './CommsConversationComposer'
import { CommsStateControl } from './CommsStateControl'
import { CommsTimeline } from './CommsTimeline'
import { CustomerIdentityTile } from './CustomerIdentityTile'
import { formatWaitShort } from './inbox-format'

/**
 * The open conversation (docs/plans/2026-09-28-comms/inbox.md §3): one header
 * row — who, the matter and its state, who holds it, Resolve, the customer's
 * details and the rest — then the timeline and the reply card.
 */
export const CommsReader = ({ id }: { id: string }) => {
  const { t, i18n } = useTranslation('comms')
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const { pushToast } = useToasts()
  const detail = useCommsConversation(id)
  const conversation = detail.data?.conversation
  const moreMenu = useContextMenu()
  const moreButton = useRef<HTMLButtonElement | null>(null)
  const now = useNow(60_000)
  const [actionError, setActionError] = useState('')
  const run = (action: () => Promise<unknown>) => {
    setActionError('')
    void action().catch(() => setActionError(t('reader.actionError')))
  }
  const conversationPath = `/comms/conversations/${encodeURIComponent(id)}`
  // The page decides whether the details sit beside the reader or take the
  // screen; this control only says which address the reader is at.
  const detailsOpen = pathname.endsWith('/client')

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
                  name={conversation.customerLabel || t('queue.unknownCustomer')}
                  seed={conversation.customerLabel}
                  size={32}
                />
                <div className="min-w-0 flex-1">
                  <h1 className="truncate text-sm font-semibold text-[color:var(--tx)]">
                    {conversation.customerLabel || t('queue.unknownCustomer')}
                  </h1>
                  <div className="truncate text-xs text-[color:var(--tx3)]">
                    {[
                      conversation.topic,
                      t(`states.${conversation.state}`),
                      conversation.oldestNeedsReplyAt
                        ? t('reader.waitingFor', {
                          wait: formatWaitShort(conversation.oldestNeedsReplyAt, now, i18n.language),
                        }) : null,
                    ].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <CommsAssigneePicker conversation={conversation} onAction={run} />
                <CommsStateControl conversation={conversation} onAction={run} onRefused={setActionError} />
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
                  items={[{
                    kind: 'item', id: 'copy-link', label: t('reader.copyLink'),
                    onSelect: () => {
                      void navigator.clipboard?.writeText(`${window.location.origin}${conversationPath}`)
                      pushToast({ body: '', title: t('reader.linkCopied') })
                    },
                  }]}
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
            </div>
            <CommsTimeline
              conversation={conversation}
              latestMessages={detail.data?.messages ?? []}
              nextMessagesCursor={detail.data?.nextMessagesCursor}
            />
            <CommsConversationComposer conversation={conversation} messages={detail.data?.messages ?? []} />
          </>
        ) : null}
      </QueryState>
    </section>
  )
}
