import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpoint } from '@nessie/schemas'
import { CHANNEL_STATE_TONE, channelState } from '../../components/features/comms/channel-state'
import { SharePhoneChannel } from '../../components/features/comms/SharePhoneChannel'
import { WhatsAppConnectForm } from '../../components/features/comms/WhatsAppConnectForm'
import { Notice } from '../../components/primitives/Notice'
import { Pill } from '../../components/primitives/Pill'
import { Dialog } from '../../components/shared/Dialog'
import { useSessionTeam } from '../../facades/projects/hooks'
import { ChannelAgentsSection } from './ChannelAgentsSection'
import { ChannelDisconnectSection } from './ChannelDisconnectSection'
import { ChannelHeading } from './ChannelHeading'

type Remedy = 'finish' | 'reconnect'

/**
 * A WhatsApp number connected through Meta. Its page says who can read it,
 * what state it is in, and offers the one remedy that state needs: finishing a
 * setup that stopped before Meta confirmed the number, or reconnecting the
 * same number after Meta stopped accepting its access or it was disconnected.
 * Both reopen the setup form with the channel's own audience, so the result is
 * bound to this number, team and audience and keeps the channel's history.
 */
export const WhatsAppChannel = ({ endpoint, audience }: {
  endpoint: CommsEndpoint
  audience: 'personal' | 'team'
}) => {
  const { t } = useTranslation('comms')
  const team = useSessionTeam()
  const [setup, setSetup] = useState(false)
  const state = channelState(endpoint)
  const live = endpoint.status !== 'disconnected'
  const notice = state === 'finishing_setup' ? t('accounts.whatsapp.finishing')
    : state === 'needs_reconnecting' ? t('accounts.whatsapp.needsReconnecting')
      : state === 'disconnected' ? t('accounts.metaHealth.help.disconnected') : null
  // A personal number shared with the team handed its connection to the Team channel: nothing is left here.
  const remedy: Remedy | null = !endpoint.canManage || !team || (!live && !endpoint.canDisconnect) ? null
    : state === 'finishing_setup' ? 'finish'
      : state === 'needs_reconnecting' || state === 'disconnected' ? 'reconnect' : null
  const close = () => setSetup(false)
  return (
    <section className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-4">
      <ChannelHeading
        endpoint={endpoint}
        status={<span>{audience === 'personal' ? t('audience.onlyYou')
          : t('audience.sharedWithTeam', { team: team?.name ?? '' })}</span>}
      />
      <Pill data-testid="channel-state" tone={CHANNEL_STATE_TONE[state]} uppercase={false}>
        {t(`accounts.channelState.${state}`)}
      </Pill>
      {notice ? (
        <Notice className="my-3" role="status" tone={live ? 'warning' : 'neutral'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 flex-1">
              {notice}
              {state === 'needs_reconnecting' && !endpoint.canManage ? ` ${t('accounts.meta.askAdministrator')}` : ''}
            </span>
            {remedy ? (
              <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => setSetup(true)}
                type="button">
                {t(remedy === 'finish' ? 'accounts.whatsapp.finishSetup' : 'accounts.meta.reconnect')}
              </button>
            ) : null}
          </div>
        </Notice>
      ) : null}
      {audience === 'personal' && endpoint.canManage && endpoint.status === 'active' &&
        <SharePhoneChannel source={{ id: endpoint.id, address: endpoint.address, teamId: endpoint.teamId,
          provider: 'whatsapp' }} />}
      {endpoint.canManageAgents && <ChannelAgentsSection endpoint={endpoint} />}
      {live && endpoint.canDisconnect && <ChannelDisconnectSection endpoint={endpoint} />}
      <Dialog onClose={close} open={setup} size="lg" title={t('accounts.add.whatsapp')}>
        {setup && team ? (
          <WhatsAppConnectForm audience={audience} onBack={close} onConnected={close} team={team.name} />
        ) : null}
      </Dialog>
    </section>
  )
}
