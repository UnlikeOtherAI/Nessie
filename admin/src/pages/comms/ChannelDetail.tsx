import { Skeleton } from '../../components/primitives/Skeleton'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { CHANNEL_STATE_TONE, channelState } from '../../components/features/comms/channel-state'
import { isMetaProvider } from '../../components/features/comms/provider-names'
import { CommsProviderMark } from '../../components/features/comms/CommsProviderMark'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { ChannelActivationForm } from './ChannelActivationForm'
import { ChannelAgentsSection } from './ChannelAgentsSection'
import { ChannelDisconnectSection } from './ChannelDisconnectSection'
import { ChannelIncomingSection } from './ChannelIncomingSection'
import { ChannelPeopleSection } from './ChannelPeopleSection'
import { ChannelRepliesSection } from './ChannelRepliesSection'
import { ChannelServicesSection } from '../../components/features/comms/services/ChannelServicesSection'
import { useMetaConnectFlow } from '../../components/features/comms/useMetaConnectFlow'
import { SharePhoneChannel } from '../../components/features/comms/SharePhoneChannel'
import { WhatsAppTemplatesLine } from '../../components/features/comms/outreach-templates/WhatsAppTemplatesLine'

const ChannelHeading = ({ endpoint, status }: { endpoint: CommsEndpoint; status: ReactNode }) => (
  <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
    <div className="flex min-w-0 items-start gap-2">
      <span className="flex h-6 items-center">
        <CommsProviderMark labelled provider={endpoint.provider} size={16} />
      </span>
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-[color:var(--tx)] [overflow-wrap:anywhere]">{endpoint.label}</h2>
        <p className="text-sm text-[color:var(--tx3)] [overflow-wrap:anywhere]">{endpoint.address}</p>
      </div>
    </div>
    {status}
  </div>
)

const EmailChannel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  return (
    <>
      <ChannelHeading
        endpoint={endpoint}
        status={<span className="text-sm text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</span>}
      />
      {endpoint.provider === 'whatsapp' ? <WhatsAppTemplatesLine /> : null}
      <ChannelIncomingSection endpoint={endpoint} />
      {!endpoint.historyComplete ? <p className="mt-3 text-sm text-[color:var(--tx3)]">{t('accounts.historyIncomplete')}</p> : null}
      {endpoint.canManage ? <ChannelPeopleSection endpointId={endpoint.id} provider={endpoint.provider} /> : null}
      {endpoint.canManageAgents || endpoint.roomChannelId
        ? <ChannelAgentsSection endpoint={endpoint} /> : null}
      <ChannelServicesSection endpoint={endpoint} />
      {endpoint.status === 'read_only' && endpoint.canManage ? <ChannelActivationForm endpointId={endpoint.id} /> : null}
      {endpoint.status !== 'disconnected' && endpoint.canDisconnect ? <ChannelDisconnectSection endpoint={endpoint} /> : null}
    </>
  )
}

/**
 * A Facebook Page's or Instagram account's channel, in the order a person
 * needs it: what state it is in, whether messages arrive, whether Nessie
 * answers, who may, which agents may, and how to stop it.
 */
const MetaChannel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  const isAdmin = useIsOrganizationAdmin()
  const connect = useMetaConnectFlow()
  const state = channelState(endpoint)
  const live = endpoint.status !== 'disconnected'
  return (
    <>
      <ChannelHeading
        endpoint={endpoint}
        status={(
          <Pill data-testid="channel-state" tone={CHANNEL_STATE_TONE[state]} uppercase={false}>
            {t(`accounts.channelState.${state}`)}
          </Pill>
        )}
      />
      {state === 'needs_reconnecting' ? (
        <Notice className="my-3" role="status" tone="warning">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">
              {t('accounts.meta.needsReconnecting')}
              {isAdmin ? '' : ` ${t('accounts.meta.askAdministrator')}`}
            </span>
            {isAdmin ? (
              <button
                className="admin-button admin-button-secondary admin-button-compact"
                disabled={connect.busy}
                onClick={() => void connect.begin()}
                type="button"
              >
                {connect.busy ? t('accounts.add.metaOpening') : t('accounts.meta.reconnect')}
              </button>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {connect.error ? (
        <p className="mb-3 text-sm text-[color:var(--danger-text)]" role="alert">
          {t(connect.error === 'not_configured' ? 'accounts.add.metaNotConfigured' : 'accounts.add.metaFailed')}
        </p>
      ) : null}
      <ChannelIncomingSection
        canReconnect={isAdmin}
        endpoint={endpoint}
        onReconnect={() => void connect.begin()}
        reconnecting={connect.busy}
      />
      {live && endpoint.canManage ? <ChannelRepliesSection endpoint={endpoint} /> : null}
      {endpoint.canManage ? <ChannelPeopleSection endpointId={endpoint.id} provider={endpoint.provider} /> : null}
      {endpoint.canManageAgents || endpoint.roomChannelId ? <ChannelAgentsSection endpoint={endpoint} /> : null}
      <ChannelServicesSection endpoint={endpoint} />
      {live && endpoint.canDisconnect ? <ChannelDisconnectSection endpoint={endpoint} /> : null}
    </>
  )
}

export const ChannelDetail = ({ id }: { id: string }) => {
  const { t } = useTranslation('comms')
  const endpoints = useCommsEndpoints()
  const endpoint = endpoints.data?.endpoints.find((item) => item.id === id)
  if (endpoints.isLoading) return <Skeleton className="p-4" label={t('accounts.loading')} variant="detail" />
  if (endpoints.isError || !endpoint) return <p className="p-4 text-sm text-[color:var(--danger-text)]">{t('accounts.error')}</p>
  if (endpoint.provider === 'whatsapp' && endpoint.audience) return (
    <section className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
      <ChannelHeading endpoint={endpoint} status={<span>{endpoint.audience === 'personal' ? t('menu.onlyYou') : t('audience.team')}</span>} />
      <p className="mb-3 text-sm">{t(`accounts.status.${endpoint.status}`)}</p>
      {endpoint.audience === 'personal' && endpoint.canManage && endpoint.status === 'active' &&
        <SharePhoneChannel source={{ id: endpoint.id, address: endpoint.address, teamId: endpoint.teamId, provider: 'whatsapp' }} />}
      {endpoint.canManageAgents && <ChannelAgentsSection endpoint={endpoint} />}
      {endpoint.canDisconnect && <ChannelDisconnectSection endpoint={endpoint} />}
    </section>
  )
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
      {isMetaProvider(endpoint.provider) ? <MetaChannel endpoint={endpoint} /> : <EmailChannel endpoint={endpoint} />}
    </section>
  )
}
