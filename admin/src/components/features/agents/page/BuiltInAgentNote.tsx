import { Notice } from '../../../primitives/Notice'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../../lib/api-client'

/**
 * Whether a built-in agent has a conversation of the reader's own in which it
 * works as them: the Personal Assistant's, or a global agent's home. Both
 * facts are on the record — it opens a home conversation when addressed, and
 * it acts as whoever asks. Placed in a shared room it only advises, and the
 * sentence is about the home conversation alone.
 */
const worksAsReaderAtHome = (agent: Pick<AgentRecord, 'delegationMode' | 'dmAddressable'>): boolean =>
  agent.dmAddressable === true && agent.delegationMode === 'act_as_requesting_user'

/**
 * Why the shared configuration stays fixed while personal model selection remains available. A lead-in inside the
 * ordinary tabs rather than a screen of its own: the reader sees the same
 * sections everyone else sees, and is told why they are inert.
 *
 * About passes the agent, and the note then also says what a person decides
 * what to tell it by: their conversation with it is theirs alone, and it can
 * do there only what they can.
 */
export const BuiltInAgentNote = ({ agent }: {
  agent?: Pick<AgentRecord, 'agentKind' | 'delegationMode' | 'dmAddressable'>
}) => {
  const { t } = useTranslation('agentPage')
  return (
  <Notice data-testid="built-in-agent-note" size="sm" tone="neutral">
    <span className="font-medium text-[color:var(--tx)]">{t('builtIn.provided')}.</span>{' '}
    {t('builtIn.description')}
    {agent && worksAsReaderAtHome(agent) ? ` ${t('builtIn.homeConversation')}` : null}
    {agent?.agentKind === 'personal_assistant' ? ` ${t('builtIn.personalAppearance')}` : null}
  </Notice>
  )
}
