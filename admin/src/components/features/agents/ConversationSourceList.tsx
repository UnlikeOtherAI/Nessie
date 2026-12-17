import type { ConversationSourceRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Icon } from '../../primitives/icons'
import { SectionLabel } from '../../primitives/SectionLabel'
import { CONVERSATION_SOURCE_ICONS } from './conversations/conversation-source-icon'

/**
 * On a conversation's Triggers tab, for its DM's person: what else reports
 * into this conversation besides the triggers listed above it — a project's
 * ticket updates, a watch, a trigger somebody else set up. A source the
 * reader may not read arrives with `name: null` and is named by its kind
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). It
 * answers "why does this conversation get updates?", which is what decides
 * whether to move them (the header's "Move updates to a new conversation").
 */
export const ConversationSourceList = ({ sources }: { sources: readonly ConversationSourceRecord[] }) => {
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
    </div>
  )
}
