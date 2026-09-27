import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CONVERSATION_SEARCH_MAX_CHARS } from '@nessie/schemas'

import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'
import type { AgentRecord } from '../../../../lib/api-client'
import { Input } from '../../../shared/FormControls'
import { agentDisplayName } from '../agent-display-name'
import { AgentConversationList, openListCadence } from './AgentConversationList'
import { AgentConversationStartButton, useAgentConversationStart } from './AgentConversationStart'

/**
 * How many conversations each "Show more" adds — a screenful and then some,
 * so paging back through a long history is a handful of presses, not dozens.
 */
export const AGENT_CONVERSATION_BROWSER_PAGE_SIZE = 30

/**
 * The column's width. `useAgentConversationsColumn` reads the same number to
 * decide whether it fits, so the two can never disagree about how wide it is.
 */
export const AGENT_CONVERSATIONS_COLUMN_WIDTH = 256

/** How long typing rests before the list asks the server again. */
const SEARCH_DEBOUNCE_MS = 250

type AgentConversationBrowserProps = {
  agent: AgentRecord
  /** The agent DM on screen — where a new conversation starts. */
  channelId: string
  /** The conversation the route names, marked in the list; null on the DM's home. */
  activeThreadId: string | null
  /**
   * `column` stands beside the conversation, as tall as the page, with its own
   * scroller; `tab` is the page's first section on a width with no room for a
   * column, and scrolls with the section it is in.
   */
  layout: 'column' | 'tab'
}

/**
 * Every conversation held in an agent DM: start another, search them, and page
 * back through all of them.
 *
 * One component in two places, decided by the room the page has
 * (`useAgentConversationsColumn`): a column on the left when the conversation
 * keeps a readable width beside it, otherwise the DM's first tab. The rows and
 * their order are `AgentConversationList`'s, and the button is the rail
 * column's (`AgentConversationStartButton`) — nothing here is a second copy.
 *
 * The search is the server's (`?q=`), so it reaches conversations no page has
 * loaded yet; while it runs the previous answer stays up rather than blanking.
 */
export const AgentConversationBrowser = ({
  activeThreadId,
  agent,
  channelId,
  layout,
}: AgentConversationBrowserProps) => {
  const { t } = useTranslation('agentConversations')
  const { t: agentT } = useTranslation('agents')
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, SEARCH_DEBOUNCE_MS)
  const start = useAgentConversationStart({ activeThreadId, agentId: agent.id, channelId })
  const name = agentDisplayName(agent, agentT)

  const controls = (
    <div
      className={[
        'flex flex-col gap-2 border-b border-[color:var(--sep)] p-3',
        // The tab scrolls with its section, so its controls stay pinned above
        // the rows they act on.
        layout === 'tab' ? 'sticky top-0 z-[var(--layer-stack)] bg-[color:var(--main)]' : 'flex-shrink-0',
      ].join(' ')}
    >
      {layout === 'column' ? (
        <h2 className="px-1 text-sm font-semibold text-[color:var(--tx)]">{t('browser.title')}</h2>
      ) : null}
      <AgentConversationStartButton
        control={start}
        testIds={{ button: 'agent-conversations-browser-start', nudge: 'agent-conversations-browser-nudge' }}
      />
      <Input
        aria-label={t('browser.searchLabel', { name })}
        autoComplete="off"
        data-testid="agent-conversations-browser-search"
        maxLength={CONVERSATION_SEARCH_MAX_CHARS}
        onChange={(event) => setSearch(event.target.value)}
        placeholder={t('browser.searchPlaceholder')}
        size="compact"
        type="search"
        value={search}
      />
    </div>
  )

  const list = (
    <AgentConversationList
      activeChannelId={channelId}
      activeThreadId={activeThreadId}
      agentId={agent.id}
      flash={start.nudge}
      pageSize={AGENT_CONVERSATION_BROWSER_PAGE_SIZE}
      presentation="column"
      refetchInterval={openListCadence}
      // The DM's own conversations: the rooms the agent merely works in are
      // not conversations in the DM (docs/standards/reply-threads.md).
      roomId={channelId}
      search={debouncedSearch}
    />
  )

  if (layout === 'tab') {
    return (
      <section aria-label={t('browser.title')} data-testid="agent-conversations-tab">
        {controls}
        {list}
      </section>
    )
  }

  return (
    <aside
      aria-label={t('browser.title')}
      className="flex h-full flex-shrink-0 flex-col border-r border-[color:var(--sep)] bg-[color:var(--main)]"
      data-testid="agent-conversations-column"
      style={{ width: AGENT_CONVERSATIONS_COLUMN_WIDTH }}
    >
      {controls}
      <div className="min-h-0 flex-1 overflow-y-auto">{list}</div>
    </aside>
  )
}
