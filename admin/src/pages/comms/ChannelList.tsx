import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { channelState } from '../../components/features/comms/channel-state'
import { isMetaProvider, isWebsiteChatProvider } from '../../components/features/comms/provider-names'
import { CommsProviderMark } from '../../components/features/comms/CommsProviderMark'
import { WebsiteChannelRows, useWebsiteChannels } from '../../components/features/comms/newsletter/signup/WebsiteChannels'
import { EmptyState } from '../../components/shared/EmptyState'
import { QueryState } from '../../components/shared/QueryState'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { useSessionTeam } from '../../facades/projects/hooks'
import { EndpointHealthLabel } from './ChannelIncomingSection'

const ChannelStateLine = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  if (isWebsiteChatProvider(endpoint.provider) && endpoint.status !== 'disconnected') {
    // A website chat is a working channel once Nessie has seen its code load on an allowed site.
    return (
      <div className={`mt-1 text-xs ${endpoint.activatedAt ? 'text-[color:var(--tx3)]' : 'text-[color:var(--warning-text)]'}`}>
        {endpoint.activatedAt ? t('accounts.webLive') : t('accounts.webWaiting')}
      </div>
    )
  }
  // A channel with a source connection — a Page, a Meta WhatsApp number, a shared Gmail — says what to act on.
  if (!isMetaProvider(endpoint.provider) && !endpoint.connection) {
    return <div className="mt-1 text-xs text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</div>
  }
  const state = channelState(endpoint)
  const attention = state === 'needs_reconnecting' || state === 'finishing_setup'
  return (
    <div className={`mt-1 text-xs ${attention ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}`}>
      {t(`accounts.channelState.${state}`)}
    </div>
  )
}

/**
 * Every channel the reader can see, each marked with where its messages come
 * from, then the websites a signup form is live on. With none, the column
 * widens into the page's one explanation of what a channel is, ending in
 * Add channel for whoever may press it.
 */
export const ChannelList = ({ onAdd, selectedId, wide = false }: {
  onAdd?: () => void
  selectedId?: string
  wide?: boolean
}) => {
  const { t } = useTranslation('comms')
  const team = useSessionTeam()
  const endpoints = useCommsEndpoints()
  const rows = endpoints.data?.endpoints ?? []
  // A number named after itself says who reads it instead of repeating itself.
  const subtitle = (endpoint: CommsEndpoint) => endpoint.address && endpoint.address !== endpoint.label
    ? endpoint.address
    : endpoint.audience === 'personal' ? t('audience.onlyYou')
      : endpoint.audience === 'team' && team ? t('audience.sharedWithTeam', { team: team.name })
        : endpoint.address || (isWebsiteChatProvider(endpoint.provider) ? t('accounts.webNoSite') : '')
  const websites = useWebsiteChannels()
  return (
    <aside className={`min-h-0 w-full overflow-y-auto border-r border-[color:var(--sep)] ${wide ? '' : 'md:w-[280px] md:shrink-0'}`}>
      <QueryState
        errorLabel={t('accounts.error')}
        loadingLabel={t('accounts.loading')}
        query={endpoints}
      >
        {() => rows.length === 0 && websites.length === 0 ? (
          <EmptyState
            action={onAdd ? (
              <button className="admin-button admin-button-primary admin-button-compact" onClick={onAdd} type="button">
                {t('accounts.add.action')}
              </button>
            ) : undefined}
            className="m-3"
            title={t('accounts.empty')}
          >
            {t('accounts.emptyHelp')}
          </EmptyState>
        ) : <>{rows.map((endpoint) => (
          <Link
            aria-current={selectedId === endpoint.id ? 'page' : undefined}
            className={`block border-b border-[color:var(--sep)] px-3 py-3 hover:bg-[color:var(--overlay)] ${selectedId === endpoint.id ? 'bg-[color:var(--overlay)]' : ''}`}
            key={endpoint.id}
            to={`/comms/accounts/${encodeURIComponent(endpoint.id)}`}
          >
            <div className="flex min-w-0 gap-2">
              <span className="flex h-5 items-center">
                <CommsProviderMark labelled provider={endpoint.provider} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{endpoint.label}</div>
                <div className="truncate text-xs text-[color:var(--tx3)]">{subtitle(endpoint)}</div>
                <ChannelStateLine endpoint={endpoint} />
                <EndpointHealthLabel endpoint={endpoint} />
              </div>
            </div>
          </Link>
        ))}
        <WebsiteChannelRows forms={websites} /></>}
      </QueryState>
    </aside>
  )
}
