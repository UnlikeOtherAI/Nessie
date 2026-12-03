import { Skeleton } from '../../components/primitives/Skeleton'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { CHANNEL_STATE_TONE, channelState } from '../../components/features/comms/channel-state'
import { isMetaProvider } from '../../facades/comms/provider-names'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { useIsOrganizationAdmin } from '../../facades/auth/hooks'
import { useCommsEndpoints } from '../../facades/comms/hooks'
import { ChannelActivationForm } from './ChannelActivationForm'
import { ChannelAgentsSection } from './ChannelAgentsSection'
import { ChannelDisconnectSection } from './ChannelDisconnectSection'
import { ChannelHeading } from './ChannelHeading'
import { ChannelIncomingSection } from './ChannelIncomingSection'
import { ChannelPeopleSection } from './ChannelPeopleSection'
import { ChannelRepliesSection } from './ChannelRepliesSection'
import { ChannelServicesSection } from '../../components/features/comms/services/ChannelServicesSection'
import { useMetaConnectFlow } from '../../components/features/comms/useMetaConnectFlow'
import { WhatsAppTemplatesLine } from '../../components/features/comms/outreach-templates/WhatsAppTemplatesLine'
import { SharedMailReconnectNotice } from './SharedMailReconnectNotice'
import { MailAiAppsDoorway } from '../../components/features/paired-agents/MailAiAppsDoorway'
import { EditMailbox } from '../../components/features/mailbox-connections/EditMailbox'
import { RenameChannel } from './RenameChannel'
import { WhatsAppChannel } from './WhatsAppChannel'

const EmailChannel = ({ endpoint }: { endpoint: CommsEndpoint }) => {
  const { t } = useTranslation('comms')
  return (
    <>
      <ChannelHeading
        endpoint={endpoint}
        status={<span className="text-sm text-[color:var(--tx3)]">{t(`accounts.status.${endpoint.status}`)}</span>}
      />
      {endpoint.provider === 'whatsapp' ? <WhatsAppTemplatesLine /> : null}
      {/* A channel on a connected mailbox is edited here; the server says who may. */}
      {endpoint.mailboxConnectionId && endpoint.canEditMailbox
        ? <div className="pb-3"><EditMailbox connectionId={endpoint.mailboxConnectionId} /></div>
        // A Google-backed email channel has no stored sign-in to edit: its name is what there is to change.
        : endpoint.provider === 'email' && !endpoint.mailboxConnectionId && endpoint.canManage
          && endpoint.status !== 'disconnected'
          ? <div className="pb-3"><RenameChannel endpoint={endpoint} /></div> : null}
      <SharedMailReconnectNotice endpoint={endpoint} />
      <ChannelIncomingSection endpoint={endpoint} />
      {!endpoint.historyComplete ? <p className="mt-3 text-sm text-[color:var(--tx3)]">{t('accounts.historyIncomplete')}</p> : null}
      {endpoint.canManage ? <ChannelPeopleSection endpointId={endpoint.id} provider={endpoint.provider} /> : null}
      {endpoint.canManageAgents || endpoint.roomChannelId
        ? <ChannelAgentsSection endpoint={endpoint} /> : null}
      <ChannelServicesSection endpoint={endpoint} />
      {endpoint.provider === 'email' && endpoint.status !== 'disconnected'
        ? <div className="mt-6"><MailAiAppsDoorway kind="channel" /></div> : null}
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
  if (endpoint.provider === 'whatsapp' && endpoint.audience) {
    return <WhatsAppChannel audience={endpoint.audience} endpoint={endpoint} />
  }
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
      {isMetaProvider(endpoint.provider) ? <MetaChannel endpoint={endpoint} /> : <EmailChannel endpoint={endpoint} />}
    </section>
  )
}
