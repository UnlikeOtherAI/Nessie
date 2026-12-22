import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useEnrollCommsEndpoint } from '../../../facades/comms/management'
import type { MailboxConnectionRecord } from '../../../lib/api-client'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { EMAIL_ADDRESSES_PATH } from '../../../components/features/email-addresses/email-address-paths'
import { AccountAgents } from './AccountAccess'
import { AdminContent } from './AdminContent'
import { ConnectMailbox } from './ConnectMailbox'

export default function NewEmail({ publish }: AdminPublisher) {
  const { t } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const admin = useIsOrganizationAdmin()
  const teamId = me?.context.teamId
  const clientsOnly = new URLSearchParams(useLocation().search).get('clients') === '1'
  if (!teamId || (!admin && !clientsOnly)) return <AdminContent publish={publish} title={t('emailAddresses.title')}
    items={[{ id: 'unavailable', kind: 'empty',
      label: t(admin ? 'emailAddresses.chooseTeam' : 'emailAddresses.adminRequired') }]} />
  return <Wizard key={[me.user.id, teamId, clientsOnly].join('/')} publish={publish}
    teamId={teamId} clientsOnly={clientsOnly} />
}

function Wizard({ teamId, clientsOnly, publish }: AdminPublisher & { teamId: string; clientsOnly: boolean }) {
  const { t } = useTranslation('settingsConnections')
  const { t: comms } = useTranslation('comms')
  const [mailbox, show] = useState<MailboxConnectionRecord>()
  const [clients, advance] = useState(clientsOnly)
  const connected = useRef(false)
  const enroll = useEnrollCommsEndpoint()
  const navigation = usePhoneNavigation()
  const open = useOpenRoute()
  const back = () => {
    if (navigation) navigation.performRouteBack()
    else void open(clientsOnly ? '/comms/accounts' : EMAIL_ADDRESSES_PATH, { replace: true })
  }
  if (!mailbox) return <ConnectMailbox publish={publish} clientsOnly={clientsOnly} scope="team" teamId={teamId}
    onClose={() => { if (!connected.current) back() }}
    onConnected={connection => { connected.current = true; show(connection) }} />
  const address = mailbox.address
  if (!clients) return <AccountAgents publish={publish} title={t('emailAddresses.wizard.agentsTitle')}
    items={[{ id: 'lead', kind: 'notice', label: t('emailAddresses.wizard.agentsLead', { address }) }]}
    accountId={'mailbox:' + mailbox.id} proceed={{ label: t('emailAddresses.wizard.continue'), run: () => advance(true) }} />
  const items: AdminItem[] = [{ id: 'lead', kind: 'row',
    label: t(clientsOnly ? 'emailAddresses.wizard.restrictedClientsLead' : 'emailAddresses.wizard.clientsLead', { address }),
    detail: t(clientsOnly ? 'emailAddresses.wizard.restrictedClientsReadOnly' : 'emailAddresses.wizard.clientsReadOnly') }]
  if (enroll.isError) items.push({ id: 'error', kind: 'notice', tone: 'danger', label: comms('accounts.enrollError') })
  items.push({ id: 'enroll', kind: 'button', primary: true, disabled: enroll.isPending,
    label: t('emailAddresses.wizard.addToClients'), run: () => enroll.mutate(mailbox.id, {
      onSuccess: ({ id }) => void open('/comms/accounts/' + encodeURIComponent(id), { replace: true }),
    }) }, { id: 'skip', kind: 'button', disabled: enroll.isPending, label: t('emailAddresses.wizard.notNow'), run: back })
  return <AdminContent publish={publish} title={t('emailAddresses.wizard.clientsTitle')} items={items} />
}
