import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { AgentRecord } from '../../../lib/api-client'
import { Notice } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'

const systemAgentPills = (t: TFunction<'agents'>, agent: AgentRecord): string[] => {
  const pills = [
    agent.surfacePolicy === 'dm_only' ? t('systemAgent.dmOnly') : t('systemAgent.sharedSurface'),
    agent.delegationMode === 'act_as_requesting_user'
      ? t('systemAgent.actsAsUser')
      : t('systemAgent.noDelegation'),
  ]
  const providerModel = [agent.provider, agent.model].filter(Boolean).join(' / ')
  if (providerModel) pills.push(providerModel)
  return pills
}

/**
 * What sets a Nessie-provided agent apart, said once in its own home
 * conversation — the Personal Assistant's DM, or a global agent's such as the
 * Agent Designer's: the conversation is the reader's alone, the agent works in
 * it with their permissions, and who shapes it (the organisation's
 * administrators for the Personal Assistant, Nessie's own releases for a
 * global agent).
 *
 * It carries only what the Agent section does not already show. The identity
 * card above it has the name, avatar and status, the screen header says the
 * agent is system managed, and Instructions and Tools are the agent's prompt
 * and everything it can reach — so none of them is repeated here.
 */
export const SystemAgentBanner = ({ agent }: { agent: AgentRecord }) => {
  const { t } = useTranslation('agents')
  return (
    <Notice data-testid="system-agent-banner" padding="lg" radius="xl" tone="info">
      <p className="leading-6 text-[color:var(--tx)]">
        {agent.agentKind === 'personal_assistant'
          ? t('systemAgent.personalAssistantNotice')
          : t('systemAgent.globalAgentNotice')}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {systemAgentPills(t, agent).map((pill) => (
          <Pill key={pill} radius="capsule" size="sm" tone="info" uppercase={false}>
            {pill}
          </Pill>
        ))}
      </div>
    </Notice>
  )
}
