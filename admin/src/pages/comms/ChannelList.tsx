import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { channelState } from '../../components/features/comms/channel-state'
import { isMetaProvider } from '../../components/features/comms/provider-names'
import { CommsProviderMark } from '../../components/features/comms/CommsProviderMark'
import { QueryState } from '../../components/shared/QueryState'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { EndpointHealthLabel } from './ChannelIncomingSection'
import { useAdminContentFrame } from '../../components/shared/AdminContentFrame'

const ChannelStateLine = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  if (!isMetaProvider(endpoint.provider)) {
    return <div className="mt-1 text-xs text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</div>
  }
  const state = channelState(endpoint)
  return (
    <div className={`mt-1 text-xs ${state === 'needs_reconnecting' ? 'text-[color:var(--warning-text)]' : 'text-[color:var(--tx3)]'}`}>
      {t(`accounts.channelState.${state}`)}
    </div>
  )
}

/** Every channel the reader can see, each marked with where its messages come from. */
export const ChannelList = ({ selectedId }: { selectedId?: string }) => {
  const { SectionLinks } = useAdminContentFrame()
  const { t } = useTranslation('comms')
  const endpoints = useCommsEndpoints()
  const rows = endpoints.data?.endpoints ?? []
  return (
    <aside className="min-h-0 w-full overflow-y-auto border-r border-[color:var(--sep)] bg-[color:var(--panel)] md:w-[280px] md:shrink-0">
      <QueryState
        emptyLabel={t('accounts.empty')}
        errorLabel={t('accounts.error')}
        isEmpty={rows.length === 0}
        loadingLabel={t('accounts.loading')}
        query={endpoints}
      >
        {() => rows.map((endpoint) => (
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
                <div className="truncate text-xs text-[color:var(--tx3)]">{endpoint.address}</div>
                <ChannelStateLine endpoint={endpoint} />
                <EndpointHealthLabel endpoint={endpoint} />
              </div>
            </div>
          </Link>
        ))}
      </QueryState>
      <div className="px-3 pb-4">
        <SectionLinks />
      </div>
    </aside>
  )
}
