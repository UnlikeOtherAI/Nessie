import { useRef } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { useCommsMutation, type CommsDetail } from '../../../facades/comms/hooks'

type Conversation = CommsDetail['conversation']

/** States a person closes by hand; the API offers nothing further from them here. */
const SETTLED = new Set<Conversation['state']>(['resolved', 'closed_inactivity'])

/**
 * The conversation's state as a split button (docs/plans/2026-09-28-comms/inbox.md §3):
 * Resolve, and beside it exactly the transitions the API accepts. While a
 * customer reply is outstanding the server refuses both, so they stay on
 * screen, unavailable, saying why — pressing Resolve then says it too, for a
 * touch screen that has no hover.
 */
export const CommsStateControl = ({ conversation, onError }: {
  conversation: Conversation
  /** The header's alert line: a message, or '' to clear it. */
  onError: (message: string) => void
}) => {
  const { t } = useTranslation('comms')
  const menu = useContextMenu()
  const chevron = useRef<HTMLButtonElement | null>(null)
  const mutation = useCommsMutation(conversation.id)
  if (!conversation.permissions.canUpdateState || SETTLED.has(conversation.state)) {
    return <span className="comms-state-label">{t(`states.${conversation.state}`)}</span>
  }
  const replyOwed = Boolean(conversation.oldestNeedsReplyAt)
  const reason = t('reader.replyFirst')
  const busy = mutation.update.isPending
  const change = (state: 'resolved' | 'waiting_on_customer') => {
    onError('')
    mutation.update.mutateAsync({ expectedRevision: conversation.revision, state })
      .catch(() => onError(t('reader.actionError')))
  }
  const items: ContextMenuItem[] = [
    { kind: 'item', id: 'resolved', label: t('reader.resolve'), disabled: replyOwed, disabledReason: reason,
      onSelect: () => change('resolved') },
  ]
  if (conversation.state !== 'waiting_on_customer') {
    items.push({ kind: 'item', id: 'waiting', label: t('states.waiting_on_customer'), disabled: replyOwed,
      disabledReason: reason, onSelect: () => change('waiting_on_customer') })
  }
  return (
    <span className="comms-split-button">
      <button
        aria-describedby={replyOwed ? `resolve-reason-${conversation.id}` : undefined}
        aria-disabled={replyOwed || busy ? true : undefined}
        className="comms-split-main"
        onClick={() => {
          if (busy) return
          if (replyOwed) onError(reason)
          else change('resolved')
        }}
        title={replyOwed ? reason : undefined}
        type="button"
      >
        {t('reader.resolve')}
      </button>
      {replyOwed ? <span className="sr-only" id={`resolve-reason-${conversation.id}`}>{reason}</span> : null}
      <button
        aria-expanded={menu.anchor !== null}
        aria-haspopup="menu"
        aria-label={t('reader.stateMenu')}
        className="comms-split-chevron"
        disabled={busy}
        onClick={(event) => menu.openFor(event.currentTarget)}
        ref={chevron}
        title={t('reader.stateMenu')}
        type="button"
      >
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" strokeWidth={2} />
      </button>
      <ContextMenu
        anchor={menu.anchor}
        items={items}
        label={t('reader.stateMenu')}
        onClose={menu.close}
        returnFocusRef={chevron}
      />
    </span>
  )
}
