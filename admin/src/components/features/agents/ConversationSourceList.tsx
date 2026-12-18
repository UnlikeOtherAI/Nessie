import type { ConversationSourceRecord } from '@nessie/schemas'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { SectionLabel } from '../../primitives/SectionLabel'
import type { ConversationMoveDoorway } from '../channels/move-conversation-updates'
import { CONVERSATION_SOURCE_ICONS } from './conversations/conversation-source-icon'

/**
 * On a conversation's Triggers tab, for its DM's person: what else reports
 * into this conversation besides the triggers listed above it — a project's
 * ticket updates, a watch, a trigger somebody else set up. A source the
 * reader may not read arrives with `name: null` and is named by its kind
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). It
 * answers "why does this conversation get updates?", which is what decides
 * whether to move them, so the move sits under it (`action`).
 */
export const ConversationSourceList = ({ action = null, sources }: {
  action?: ReactNode
  sources: readonly ConversationSourceRecord[]
}) => {
  const { t } = useTranslation('agents')
  const { t: kindText } = useTranslation('agentConversations')
  if (sources.length === 0) return null
  return (
    <div className="grid gap-1" data-testid="conversation-sources-here">
      <SectionLabel>{t('triggers.alsoHere.title')}</SectionLabel>
      <p className="text-xs text-[color:var(--tx3)]">{t('triggers.alsoHere.description')}</p>
      <ul className="grid divide-y divide-[color:var(--sep)]">
        {sources.map((source) => (
          <li className="flex min-h-11 items-center gap-2 text-sm text-[color:var(--tx)]"
            data-testid="conversation-source-row" key={source.id}>
            <Icon name={CONVERSATION_SOURCE_ICONS[source.kind]} />
            <span className="min-w-0 truncate">{source.name ?? kindText(`source.${source.kind}`)}</span>
          </li>
        ))}
      </ul>
      {action ? <div className="text-sm">{action}</div> : null}
    </div>
  )
}

/**
 * "Move updates to a new conversation" on the Triggers tab: the same press as
 * the conversation header's menu item (`useConversationMoveDoorway`, one per
 * surface), whose notices the header shows.
 */
export const MoveUpdatesAction = ({ doorway }: { doorway: ConversationMoveDoorway }) => {
  const { t: channelText } = useTranslation('channels')
  return (
    <button
      className={'inline-flex min-h-11 items-center text-[color:var(--lnk)] underline-offset-2 hover:underline '
        + 'disabled:cursor-not-allowed disabled:opacity-50'}
      data-testid="conversation-sources-move"
      disabled={doorway.notice?.kind === 'pending'}
      onClick={doorway.onMove}
      title={channelText('child.move.headerTitle')}
      type="button"
    >
      {channelText('child.move.headerAction')}
    </button>
  )
}
