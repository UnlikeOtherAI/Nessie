import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { AgentClientsChannel } from '@nessie/schemas'

import { useAgentClientsChannels } from '../../../../facades/comms/agents'
import { commsAgentModeKeys, isCommsAgentResponder } from '../../comms/agent-mode-policy'
import { Pill } from '../../../primitives/Pill'
import { QueryState } from '../../../shared/QueryState'

const linkClass = 'text-[color:var(--lnk)] hover:underline'

/** The role in the words the channel's own Agents section uses for it. */
const useRoleLabel = () => {
  const { t } = useTranslation('comms')
  return (channel: AgentClientsChannel) => t(commsAgentModeKeys(channel.provider, channel.mode).label)
}

/**
 * What stops the agent working here, in the order a person would fix it: the
 * channel itself, then the authority its role was given with. Renewing a role
 * is done on the channel's page, so the line links there.
 */
const ChannelProblem = ({ channel }: { channel: AgentClientsChannel }) => {
  const { t } = useTranslation('agentPage')
  const problem = channel.status === 'disconnected' ? t('access.clientsChannels.disconnected')
    : channel.status === 'read_only' ? t('access.clientsChannels.readOnly')
      : channel.authorized ? null : t('access.clientsChannels.needsRenewal')
  if (!problem) return null
  return (
    <p className="text-xs text-[color:var(--warning-text)]" data-testid="agent-clients-channel-problem">
      {problem}{' '}
      <Link className={linkClass} to={`/comms/accounts/${encodeURIComponent(channel.endpointId)}`}>
        {t('access.clientsChannels.openChannel')}
      </Link>
    </p>
  )
}

const ChannelRow = ({ channel }: { channel: AgentClientsChannel }) => {
  const { t } = useTranslation('agentPage')
  const { t: tc } = useTranslation('comms')
  const role = useRoleLabel()
  const chat = channel.websiteChat
  return (
    <li className="grid gap-1 py-3" data-endpoint-id={channel.endpointId}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Link className={`${linkClass} min-w-0 truncate text-sm font-semibold`}
          to={`/comms/accounts/${encodeURIComponent(channel.endpointId)}`}>
          {channel.label}
        </Link>
        <Pill size="sm" tone="muted" uppercase={false}>{tc(`providers.${channel.provider}`)}</Pill>
        <Pill size="sm" tone="outline" uppercase={false}>{role(channel)}</Pill>
        {!isCommsAgentResponder(channel.mode) ? null : (
          <Pill size="sm" tone={channel.hasInstructions ? 'info' : 'muted'} uppercase={false}>
            {t(channel.hasInstructions ? 'access.clientsChannels.instructionsSet' : 'access.clientsChannels.noInstructions')}
          </Pill>
        )}
      </div>
      <ChannelProblem channel={channel} />
      {chat ? (
        <p className="text-xs text-[color:var(--tx3)]">
          {chat.answerFolders.length > 0
            ? t('access.clientsChannels.folders', { folders: chat.answerFolders.map((folder) => folder.name).join(', ') })
            : t('access.clientsChannels.noFolders')}
          {' · '}
          {chat.autoRepliesPaused
            ? t('access.clientsChannels.paused')
            : t('access.clientsChannels.repliesToday', { limit: chat.autoRepliesPerDay, today: chat.autoRepliesToday })}
        </p>
      ) : null}
    </li>
  )
}

/**
 * "Clients channels" on the agent's Access tab: every customer channel the
 * agent works on in the selected team, each a doorway to the channel's page,
 * where its role and instructions are changed, with what stops it working
 * there; then the way to the channel list to add it to another.
 */
export const AgentClientsChannels = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agentPage')
  const channels = useAgentClientsChannels(agentId)
  return (
    <QueryState errorLabel={t('access.clientsChannels.error')} loadingLabel={t('access.clientsChannels.loading')}
      query={channels}>
      {() => {
        const rows = channels.data?.channels ?? []
        if (rows.length === 0) {
          return (
            <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-clients-channels-empty">
              {t('access.clientsChannels.empty')}{' '}
              <Link className={linkClass} to="/comms/accounts">{t('access.clientsChannels.openChannels')}</Link>
            </p>
          )
        }
        return (
          <div className="grid gap-2" data-testid="agent-clients-channels">
            <ul className="divide-y divide-[color:var(--sep)]" aria-label={t('access.clientsChannels.title')}>
              {rows.map((channel) => <ChannelRow channel={channel} key={channel.endpointId} />)}
            </ul>
            {rows.some((channel) => channel.provider === 'web') ? (
              <p className="text-sm text-[color:var(--tx2)]">{t('access.clientsChannels.visitorRule')}</p>
            ) : null}
            <p className="text-sm">
              <Link className={linkClass} data-testid="agent-clients-channels-add" to="/comms/accounts">
                {t('access.clientsChannels.addAnother')}
              </Link>
            </p>
          </div>
        )
      }}
    </QueryState>
  )
}
