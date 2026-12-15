import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointListResponse } from '@nessie/schemas'
import { Button } from '../../primitives/Button'
import { CommsProviderMark } from '../../shared/CommsProviderMark'
import { Dialog } from '../../shared/Dialog'
import { useCommsMetaStatus } from '../../../facades/comms/meta'
import { useEnrollCommsEndpoint } from '../../../facades/comms/management'
import { useClientsSmsConnection, useClientsSmsNumbers } from '../../../facades/comms/clients-sms'
import { claimError } from '../../../lib/claimed-errors'
import { useMetaConnectFlow } from './useMetaConnectFlow'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useWhatsAppStatus } from '../../../facades/comms/whatsapp'
import { WhatsAppConnectForm } from './WhatsAppConnectForm'
import { useSmsStatus } from '../../../facades/sms/hooks'
import { useAppleBusinessChannel } from '../../../facades/comms/apple-business'
import { ChannelAudiencePicker, type ClientsChannelAudience } from './ChannelAudiencePicker'
import { MailboxConnectionForm } from '../mailbox-connections/MailboxConnectionForm'
import { connectedMailSettingsPath } from '../../../facades/mail/settings-path'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { appDocumentPath } from '../../../lib/team-path'
import { WebsiteChatCreateForm } from './website-chat/WebsiteChatCreateForm'

const SmsConnectForm = ({ team, onBack, onConnected }: {
  team: string; onBack: () => void; onConnected: (id: string) => void
}) => {
  const { t } = useTranslation('comms')
  const { t: sms } = useTranslation('sms')
  const [audience, setAudience] = useState<ClientsChannelAudience>('personal')
  const [id, setId] = useState('')
  const numbers = useClientsSmsNumbers(audience)
  const connect = useClientsSmsConnection()
  const options = numbers.data ?? []
  const selected = options.find((row) => row.id === id) ?? (options.length === 1 ? options[0] : undefined)
  return (
    <ChannelAudiencePicker
      disabled={!selected || numbers.isError || connect.isPending}
      locked={connect.isPending}
      onAudienceChange={(value) => { setAudience(value); setId(''); connect.reset() }}
      onBack={onBack}
      onContinue={(value) => {
        if (selected && value === audience) {
          connect.mutate({ audience, id: selected.id, revision: selected.revision },
            { onError: claimError, onSuccess: (result) => onConnected(result.endpointId) })
        }
      }}
      team={team}
    >
      {numbers.isSuccess && options.length === 0 ? <p>{sms('channel.adminOnly')}</p> : null}
      {options.length > 0 ? (
        <label className="grid gap-2">{sms('number')}
          <select className="admin-input" onChange={(event) => setId(event.target.value)} value={selected?.id ?? ''}>
            <option value="">{t('smsChannel.choose')}</option>
            {options.map((row) => <option key={row.id} value={row.id}>{row.address}</option>)}
          </select>
        </label>
      ) : null}
      {(numbers.isError || connect.isError) ? <p role="alert">{t('smsChannel.unavailable')}</p> : null}
    </ChannelAudiencePicker>
  )
}

/**
 * One network in the catalogue: its mark, its name, what it brings into the
 * Inbox, and the one way to connect it — or the sentence saying why not yet.
 */
const ChannelCard = ({ action, badge, body, marks, note, testId, title }: {
  action?: ReactNode
  /** Who can read the channel when only one audience is possible: Shared with the team. */
  badge?: string
  body?: string
  marks: ReactNode
  note?: string
  testId: string
  title: string
}) => (
  <div
    className={`flex flex-col gap-2 rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] p-3 ${action ? '' : 'opacity-70'}`}
    data-testid={testId}
  >
    <div className="flex items-center gap-2">
      <span className="flex items-center gap-1">{marks}</span>
      <span className="text-sm font-semibold text-[color:var(--tx)]">{title}</span>
    </div>
    {badge ? <span className="comms-audience-pill self-start">{badge}</span> : null}
    {body && <p className="flex-1 text-sm text-[color:var(--tx2)]">{body}</p>}
    {note ? <p className="text-xs text-[color:var(--tx3)]">{note}</p> : null}
    {action ? <div className="flex items-center gap-2">{action}</div> : null}
  </div>
)

/**
 * The one doorway for adding a Clients channel, laid out as the catalogue a
 * person knows from other inboxes: a card per network. Facebook & Instagram
 * leaves for Facebook's sign-in; Email chooses a mailbox the team already
 * connected and opens its new channel once it is added — or, with none yet,
 * starts Add email address, whose last step adds it here; SMS goes to the
 * organisation's phone numbers, for the people who can open them on a server
 * that has its SMS provider; Website chat, first because it needs no other
 * account, swaps the catalogue for its one-step form; WhatsApp says it is
 * not here yet.
 */
export const AddChannelDialog = ({
  availableMailboxes,
  onClose,
  open,
}: {
  availableMailboxes: CommsEndpointListResponse['availableMailboxes']
  onClose: () => void
  open: boolean
}) => {
  const { t } = useTranslation('comms')
  const { t: connectionsT } = useTranslation('settingsConnections')
  const { t: smsT } = useTranslation('sms')
  const navigate = useOpenRoute()
  const status = useCommsMetaStatus(open)
  const whatsAppStatus = useWhatsAppStatus(open)
  const [whatsAppOpen, setWhatsAppOpen] = useState(false)
  const smsStatus = useSmsStatus(open)
  const canManageNumbers = useIsOrganizationAdmin()
  const [smsOpen, setSmsOpen] = useState(false)
  const connect = useMetaConnectFlow()
  const enroll = useEnrollCommsEndpoint()
  const team = useSessionTeam()
  const teamOnly = team ? t('audience.sharedWithTeam', { team: team.name }) : undefined
  const [emailStep, setEmailStep] = useState<'audience' | 'existing' | ClientsChannelAudience | null>(null)
  const close = () => { setEmailStep(null); setWhatsAppOpen(false); setSmsOpen(false); setWebOpen(false); setMailboxId(''); onClose() }
  const [webOpen, setWebOpen] = useState(false)
  const [mailboxId, setMailboxId] = useState('')
  const selected = availableMailboxes.find((mailbox) => mailbox.id === mailboxId)
  const metaUnavailable = status.data?.configured === false || connect.error === 'not_configured'
  const hasMailboxes = availableMailboxes.length > 0

  const enrollMailbox = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    try {
      const { id } = await enroll.mutateAsync(selected.id)
      setMailboxId('')
      close()
      void navigate(`/comms/accounts/${encodeURIComponent(id)}`)
    } catch {
      // The mutation's error state renders under the form.
    }
  }

  const openChannel = (id: string) => { close(); void navigate(`/comms/accounts/${encodeURIComponent(id)}`) }
  const apple = useAppleBusinessChannel({ teamId: team?.id, enabled: open && canManageNumbers,
    onConnected: openChannel })
  if (open && (emailStep === 'personal' || emailStep === 'team')) {
    return <MailboxConnectionForm scope="user" startOpen onClose={close}
      existingQuery={emailStep === 'team' ? '?reviewChannel=team' : undefined}
      googleReturnTo={emailStep === 'team' ? new URL(appDocumentPath('/settings/google?reviewChannel=team'), window.location.origin).href : undefined}
      onConnected={(account) => {
        const settings = connectedMailSettingsPath({ id: account.id, scope: 'personal', source: 'mailbox' })
        void navigate(emailStep === 'team' ? settings + '?reviewChannel=team' : settings)
      }} />
  }
  const title = smsOpen ? 'accounts.add.sms' : whatsAppOpen ? 'accounts.add.whatsapp'
    : emailStep ? 'accounts.add.mailbox' : 'accounts.add.title'
  return (
    <Dialog description={title === 'accounts.add.title' && !webOpen ? t('accounts.add.lead') : undefined}
      onClose={close} open={open} size="lg" title={t(title)}>
      {smsOpen && team ? <SmsConnectForm team={team.name} onBack={() => setSmsOpen(false)} onConnected={openChannel} />
        : whatsAppOpen && team ? (
          <WhatsAppConnectForm team={team.name} onBack={() => setWhatsAppOpen(false)} onConnected={openChannel} />
        ) : emailStep === 'audience' && team ? (
        <ChannelAudiencePicker team={team.name} onBack={() => setEmailStep(null)}
          onContinue={(audience) => setEmailStep(audience === 'team' && hasMailboxes ? 'existing' : audience)} />
      ) : emailStep === 'existing' ? null : webOpen ? (
        <WebsiteChatCreateForm
          onBack={() => setWebOpen(false)}
          onCreated={(endpointId) => {
            setWebOpen(false)
            onClose()
            void navigate(`/comms/accounts/${encodeURIComponent(endpointId)}`)
          }}
        />
      ) : (
      <div className="grid gap-3 py-1 sm:grid-cols-2">
        <ChannelCard
          action={(
            <Button aria-expanded={webOpen} compact data-testid="add-channel-web"
              onClick={() => setWebOpen((current) => !current)} variant="primary">
              {t('accounts.add.webAction')}
            </Button>
          )}
          badge={teamOnly}
          body={t('accounts.add.webDescription')}
          marks={<CommsProviderMark provider="web" size={20} />}
          testId="add-channel-web-card"
          title={t('accounts.add.web')}
        />
        {apple.label && <ChannelCard marks={<CommsProviderMark provider="apple_business" size={20} />}
          badge={teamOnly} body={apple.label} testId="add-channel-apple-business" title={t('providers.apple_business')}
          action={<Button disabled={apple.connect.isPending} onClick={() => apple.connect.mutate()}>
            {t('accounts.add.connect')}
          </Button>}
          note={apple.connect.isError ? t('accounts.enrollError') : undefined} />}
        <ChannelCard
          marks={<CommsProviderMark provider="whatsapp" size={20} />}
          action={team && whatsAppStatus.data?.configured && <Button compact onClick={() => setWhatsAppOpen(true)}>
            {t('accounts.add.connect')}
          </Button>}
          note={whatsAppStatus.data?.configured ? t('whatsappSetup.description') : t('accounts.add.whatsappUnavailable')}
          testId="add-channel-whatsapp"
          title={t('accounts.add.whatsapp')}
        />
        <ChannelCard
          action={metaUnavailable || !canManageNumbers ? undefined : (
            <Button compact data-testid="add-channel-meta" disabled={connect.busy}
              onClick={() => void connect.begin()} variant="primary">
              {connect.busy ? t('accounts.add.metaOpening') : t('accounts.add.connect')}
            </Button>
          )}
          badge={teamOnly}
          body={t('accounts.add.metaDescription')}
          marks={<><CommsProviderMark provider="facebook" size={20} /><CommsProviderMark provider="instagram" size={20} /></>}
          note={metaUnavailable ? t('accounts.add.metaNotConfigured')
            : !canManageNumbers ? t('accounts.add.metaAdminOnly')
              : connect.error === 'failed' ? t('accounts.add.metaFailed') : undefined}
          testId="add-channel-meta-card"
          title={t('accounts.add.meta')}
        />
        <ChannelCard
          action={<Button compact data-testid="add-channel-mailbox" disabled={!team}
            onClick={() => setEmailStep('audience')}>{t('accounts.add.mailboxConnect')}</Button>}
          body={t('accounts.add.mailboxDescription')}
          marks={<CommsProviderMark provider="email" size={20} />}
          testId="add-channel-email"
          title={t('accounts.add.mailbox')}
        />
        <ChannelCard
          action={team && smsStatus.data?.configured ? (
            <Button compact data-testid="add-channel-sms" onClick={() => setSmsOpen(true)}>
              {t('accounts.add.connect')}
            </Button>
          ) : undefined}
          body={t('accounts.add.smsDescription')}
          marks={<CommsProviderMark provider="sms" size={20} />}
          note={smsStatus.data?.configured === false ? smsT('channel.notConfigured') : undefined}
          testId="add-channel-sms-card"
          title={t('accounts.add.sms')}
        />
      </div>
      )}
      {emailStep === 'existing' && hasMailboxes ? (
        <form className="mt-3 space-y-2 rounded-lg border border-[color:var(--sep)] p-3" onSubmit={(event) => void enrollMailbox(event)}>
          <label className="block text-xs font-semibold text-[color:var(--tx3)]" htmlFor="comms-add-mailbox">
            {t('accounts.add.mailboxLabel')}
          </label>
          <select
            className="admin-input w-full"
            id="comms-add-mailbox"
            onChange={(event) => setMailboxId(event.target.value)}
            value={mailboxId}
          >
            <option value="">{t('accounts.chooseMailbox')}</option>
            {availableMailboxes.map((mailbox) => (
              <option key={mailbox.id} value={mailbox.id}>
                {t('accounts.add.mailboxOption', { label: mailbox.label, address: mailbox.address })}
              </option>
            ))}
          </select>
          <p className="text-xs text-[color:var(--tx3)]">{selected?.clientsOnly
            ? connectionsT('emailAddresses.wizard.restrictedClientsLead', { address: selected.address })
            : t('accounts.enrollConsequence')}</p>
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button onClick={() => setEmailStep('team')}>{t('accounts.add.mailboxConnect')}</Button>
            <Button disabled={!selected || enroll.isPending} type="submit" variant="primary">{t('accounts.enroll')}</Button>
          </div>
          {enroll.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{t('accounts.enrollError')}</p> : null}
        </form>
      ) : null}
    </Dialog>
  )
}
