import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentConversationRecord } from '@nessie/schemas'

import type { IconName } from '../../../primitives/icons'
import { ongoingShowMore, ongoingWindow } from '../../../../facades/agents/conversations/ongoing-window'
import { fetchOlderConversations } from '../../../../facades/agents/conversations/conversation-list-state'
import type { useAgentConversations } from '../../../../facades/agents/hooks'
import { CONVERSATION_SOURCE_ICONS } from './conversation-source-icon'
import { ConversationHalfNote } from './ConversationHalfNote'

/** The quiet type of a heading in the DM's column: the column's own "Conversations" title. */
export const COLUMN_HEADING_CLASS = 'px-2 pb-1 pt-3 text-xs font-medium text-[color:var(--tx3)]'

/** The column's quiet "Show more" row. Its type comes from the list: `button { font: inherit }` outranks a size. */
export const COLUMN_MORE_CLASS = 'flex w-full rounded-lg px-2 py-1.5 text-left text-[color:var(--tx2)] '
  + 'hover:bg-[color:var(--conversations-row-hover)] hover:text-[color:var(--tx)] disabled:text-[color:var(--tx3)]'

/**
 * An agent DM's **Ongoing** section in Classic's column: one row per
 * conversation something reports into on its own — a schedule, an event, a
 * project's tickets — newest first, each with the mark of its source. Five,
 * then "Show more" (`ongoingWindow`). Nothing is drawn while there are none:
 * the chats below are then the whole list.
 */
export const AgentOngoingConversations = ({ activeThreadId, ongoing, renderRow }: {
  activeThreadId: string | null
  ongoing: { query: ReturnType<typeof useAgentConversations>; rows: AgentConversationRecord[] }
  /** The list's own row, with the source's mark before its title. */
  renderRow: (conversation: AgentConversationRecord, leading: { icon: IconName; label: string } | null) => ReactNode
}) => {
  const { t } = useTranslation('agentConversations')
  const [expanded, setExpanded] = useState(false)
  const { query, rows } = ongoing
  const shown = ongoingWindow({ activeThreadId, expanded, hasNextPage: query.hasNextPage, rows })
  if (rows.length === 0 && !shown.hasMore) return null
  const showMore = () => {
    if (query.isFetchingNextPage) return
    const step = ongoingShowMore({
      expanded, hasNextPage: query.hasNextPage, loaded: rows.length, shown: shown.rows.length,
    })
    setExpanded(step.expanded)
    if (step.fetchNextPage) fetchOlderConversations(query)
  }
  return (
    <section aria-label={t('list.ongoing')} className="flex flex-col" data-testid="agent-conversation-ongoing">
      <p aria-hidden className={COLUMN_HEADING_CLASS}>{t('list.ongoing')}</p>
      {shown.rows.length > 0 ? <div className="flex flex-col" role="list">
        {shown.rows.map((conversation) => renderRow(conversation, conversation.source
          ? { icon: CONVERSATION_SOURCE_ICONS[conversation.source.kind], label: t(`source.${conversation.source.kind}`) }
          : null))}
      </div> : null}
      {query.pageFailure || query.isFetchNextPageError ? (
        <ConversationHalfNote onRetry={showMore} slot="failed" testId="agent-conversation-ongoing-note" />
      ) : shown.hasMore ? (
        <button
          className={COLUMN_MORE_CLASS}
          data-testid="agent-conversation-ongoing-more"
          disabled={query.isFetchingNextPage}
          onClick={showMore}
          type="button"
        >
          {query.isFetchingNextPage ? t('list.loading') : t('list.showMore')}
        </button>
      ) : null}
    </section>
  )
}
