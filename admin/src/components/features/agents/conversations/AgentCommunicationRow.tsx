import { useTranslation } from 'react-i18next'
import type { AgentCommunicationSummary } from '@nessie/schemas'

import { agentMessageDisplayText } from '../../../../i18n/agent-failure-notice'
import { communicationPath } from '../../../../facades/agents/communications'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { prewarmRowHandlers, usePrewarm } from '../../../../navigation/prewarm'

/**
 * One exchange between the agent and other agents, as a row of its
 * conversation list: who it was with and what it was about, and in the panel
 * its last line. It sorts among the conversations by its last activity; the
 * list decides where it goes, this draws it.
 */
export const AgentCommunicationRow = ({
  agentId, elsewhere, exchange, presentation,
}: {
  agentId: string | undefined
  /** The exchange lives outside the room on screen: its room is named at the end. */
  elsewhere: boolean
  exchange: AgentCommunicationSummary
  presentation: 'column' | 'panel'
}) => {
  const { i18n } = useTranslation('agentConversations')
  const navigate = useOpenRoute()
  const prewarm = usePrewarm()
  const to = communicationPath(agentId ?? '', exchange.id)
  const correspondents = new Intl.ListFormat(i18n.language, { style: 'short', type: 'conjunction' }).format(
    exchange.participants.filter((participant) => participant.id !== agentId).map((participant) => participant.name),
  )
  return (
    <div role="listitem">
      <button
        className={presentation === 'column'
          ? 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-[color:var(--conversations-row-hover)]'
          : 'flex w-full items-start gap-2 border-b border-[color:var(--sep)] px-3 py-2 text-left hover:bg-[color:var(--main-hover)]'}
        data-testid="agent-communication-row"
        onClick={() => void navigate(to)}
        type="button"
        {...prewarmRowHandlers(prewarm, to)}
      >
        {presentation === 'panel' ? <span aria-hidden className="w-6 flex-shrink-0" /> : null}
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-[color:var(--tx)]">
            {correspondents ? <><span className="font-medium">{correspondents}</span>{' · '}</> : null}
            {exchange.title}
          </span>
          {presentation === 'panel' ? (
            <span className="block truncate text-xs text-[color:var(--tx2)]">{agentMessageDisplayText({
              content: exchange.lastMessagePreview,
              ...(exchange.lastMessageNotice
                ? { metadata: { agentPresentationNotice: exchange.lastMessageNotice } } : {}),
            })}</span>
          ) : null}
        </span>
        {elsewhere ? (
          <span className="max-w-24 truncate text-xs text-[color:var(--tx3)]">{exchange.channel.label}</span>
        ) : null}
      </button>
    </div>
  )
}
