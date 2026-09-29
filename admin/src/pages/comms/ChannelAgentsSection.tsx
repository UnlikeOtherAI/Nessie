import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { QueryState } from '../../components/shared/QueryState'
import {
  useClientsAgentCandidates,
  useClientsRespondingAgent,
  useSetClientsRespondingAgent,
  useStopClientsRespondingAgent,
} from '../../facades/comms/agents'
import { ChannelAgentNow, ChooseChannelAgent } from './ChannelAgentParts'

/**
 * The agent that answers this channel as the business: one responding agent,
 * whose `clients.customer_message` trigger it is, how far it goes alone, and
 * whether that trigger is on.
 */
export const ChannelAgentsSection = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const record = useClientsRespondingAgent(endpoint.id, true)
  const candidates = useClientsAgentCandidates(endpoint.id, true)
  const save = useSetClientsRespondingAgent(endpoint.id)
  const stop = useStopClientsRespondingAgent(endpoint.id)
  const roomChannelId = record.data?.roomChannelId ?? endpoint.roomChannelId
  const agent = record.data?.agent ?? null
  return (
    <section aria-labelledby="comms-channel-agents" className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-agents">{t('agents.title')}</h3>
        {roomChannelId ? (
          <Link
            className="text-sm text-[color:var(--lnk)] hover:underline"
            to={`/channels/${encodeURIComponent(roomChannelId)}`}
          >
            {t('agents.openActivity')}
          </Link>
        ) : null}
      </div>
      <p className="text-sm text-[color:var(--tx3)]">{t('agents.intro', { label: endpoint.label })}</p>
      <QueryState errorLabel={t('agents.error')} loadingLabel={t('agents.loading')} query={record}>
        {() => (
          <>
            {agent ? (
              <ChannelAgentNow agent={agent} kind="responding" save={save} stop={stop} />
            ) : (
              <p className="text-sm text-[color:var(--tx3)]">{t('agents.empty')}</p>
            )}
            {/* Keyed on the agent's settings: a save elsewhere starts the chooser from what is stored now. */}
            <ChooseChannelAgent
              candidates={candidates}
              current={agent}
              endpointId={endpoint.id}
              key={`${agent?.triggerId ?? 'none'}:${agent?.mode ?? ''}:${agent?.instructions?.general ?? ''}`}
              kind="responding"
              save={save}
            />
          </>
        )}
      </QueryState>
    </section>
  )
}
