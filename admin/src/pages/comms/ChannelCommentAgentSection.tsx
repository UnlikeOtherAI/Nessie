import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { Notice } from '../../components/primitives/Notice'
import { QueryState } from '../../components/shared/QueryState'
import {
  useClientsCommentAgent,
  useClientsCommentAgentCandidates,
  useSetClientsCommentAgent,
  useStopClientsCommentAgent,
} from '../../facades/comms/agents'
import { ChannelAgentNow, ChooseChannelAgent } from './ChannelAgentParts'

/**
 * Comments need permissions a channel may have been connected without; the
 * remedy is reconnecting, offered here unless the page's own notice above
 * already offers it.
 */
const NeedsCommentPermissions = ({ canReconnect, onReconnect, reconnecting }: {
  canReconnect: boolean
  onReconnect: () => void
  reconnecting: boolean
}) => {
  const { t } = useTranslation('comms')
  return (
    <Notice data-testid="comment-agent-needs-permissions" tone="warning">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* A basis of its own, so on a phone the long button wraps under the sentence rather than squeezing it. */}
        <span className="min-w-0 flex-[1_1_16rem]">{t('agents.comments.needsPermissions')}</span>
        {canReconnect ? (
          <button
            className="admin-button admin-button-secondary admin-button-compact"
            disabled={reconnecting}
            onClick={onReconnect}
            type="button"
          >
            {reconnecting ? t('accounts.add.metaOpening') : t('agents.comments.reconnect')}
          </button>
        ) : null}
      </div>
    </Notice>
  )
}

/**
 * The agent that answers this Facebook Page's or Instagram account's public
 * comments (docs/plans/2026-09-28-comms/event-triggers.md §8): the one
 * `social.page_comment` trigger on the channel, how far it goes alone, its
 * state, and — where the connection allows comments — the chooser that puts
 * one there; where it does not, the reconnect that would.
 */
export const ChannelCommentAgentSection = ({ canReconnect, endpoint, onReconnect, reconnecting }: {
  canReconnect: boolean
  endpoint: CommsEndpoint
  onReconnect: () => void
  reconnecting: boolean
}) => {
  const { t } = useTranslation('comms')
  const record = useClientsCommentAgent(endpoint.id, true)
  const agent = record.data?.agent ?? null
  const allowed = endpoint.commentsAllowed
  // Nobody else is offered while one answers: it is stopped first.
  const candidates = useClientsCommentAgentCandidates(endpoint.id, allowed && agent?.state !== 'live')
  const save = useSetClientsCommentAgent(endpoint.id)
  const stop = useStopClientsCommentAgent(endpoint.id)
  return (
    <section aria-labelledby="comms-channel-comment-agent" className="space-y-2 border-t border-[color:var(--sep)] py-4">
      <h3 className="text-sm font-semibold text-[color:var(--tx)]" id="comms-channel-comment-agent">
        {t('agents.comments.title')}
      </h3>
      <p className="text-sm text-[color:var(--tx3)]">{t('agents.comments.intro')}</p>
      <QueryState errorLabel={t('agents.comments.error')} loadingLabel={t('agents.comments.loading')} query={record}>
        {() => (
          <>
            {agent ? (
              <ChannelAgentNow agent={agent} kind="comments" save={save} stop={stop} />
            ) : (
              <p className="text-sm text-[color:var(--tx3)]">{t('agents.comments.empty')}</p>
            )}
            {allowed ? (
              // Keyed on the agent's settings and state: stopping it lets another be chosen.
              <ChooseChannelAgent
                candidates={candidates}
                current={agent}
                endpointId={endpoint.id}
                key={[agent?.triggerId ?? 'none', agent?.state, agent?.mode, agent?.instructions?.general].join(':')}
                kind="comments"
                save={save}
              />
            ) : (
              <NeedsCommentPermissions
                canReconnect={canReconnect}
                onReconnect={onReconnect}
                reconnecting={reconnecting}
              />
            )}
          </>
        )}
      </QueryState>
    </section>
  )
}
