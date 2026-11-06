import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointListResponse } from '@nessie/schemas'
import { CommsProviderMark } from './CommsProviderMark'
import { Dialog } from '../../shared/Dialog'
import { useCommsMetaStatus } from '../../../facades/comms/meta'
import { useEnrollCommsEndpoint } from '../../../facades/comms/management'
import { useMetaConnectFlow } from './useMetaConnectFlow'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useSmsStatus } from '../../../facades/sms/hooks'
import { smsChannelDoorway } from '../../../facades/sms/display'
import { ADD_EMAIL_ADDRESS_PATH } from '../email-addresses/email-address-paths'
import { WebsiteChatCreateForm } from './website-chat/WebsiteChatCreateForm'
import { useWhatsAppStatus } from '../../../facades/comms/whatsapp'
import { WhatsAppConnectForm } from './WhatsAppConnectForm'

const PHONE_NUMBERS_PATH = '/admin/phone-numbers'

/**
 * One network in the catalogue: its mark, its name, what it brings into the
 * Inbox, and the one way to connect it — or the sentence saying why not yet.
 */
const ChannelCard = ({ action, body, marks, note, testId, title }: {
  action?: ReactNode
  body: string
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
    <p className="flex-1 text-sm text-[color:var(--tx2)]">{body}</p>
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
 * account, swaps the catalogue for its one-step form; WhatsApp opens the
 * customer's own Meta business signup when managed registration is available.
 */
export const AddChannelDialog = ({
  availableMailboxes,
  onClose,
  open,
  startWithWhatsApp = false,
  whatsAppSessionId = null,
  whatsAppInitialNumber,
  onWhatsAppSession,
  onWhatsAppConnected,
}: {
  availableMailboxes: CommsEndpointListResponse['availableMailboxes']
  onClose: () => void
  open: boolean
  startWithWhatsApp?: boolean
  whatsAppSessionId?: string | null
  whatsAppInitialNumber?: string
  onWhatsAppSession?: (id: string) => Promise<void>
  onWhatsAppConnected?: (id: string) => void
}) => {
  const { t } = useTranslation('comms')
  const { t: smsT } = useTranslation('sms')
  const navigate = useOpenRoute()
  const status = useCommsMetaStatus(open)
  const whatsappStatus = useWhatsAppStatus(open)
  const smsStatus = useSmsStatus(open)
  const canManageNumbers = useIsOrganizationAdmin()
  const smsDoorway = smsChannelDoorway({ configured: smsStatus.data?.configured, canManage: canManageNumbers })
  const connect = useMetaConnectFlow()
  const enroll = useEnrollCommsEndpoint()
  const [mailboxOpen, setMailboxOpen] = useState(false)
  const [webOpen, setWebOpen] = useState(false)
  const [whatsappOpen, setWhatsappOpen] = useState(startWithWhatsApp || Boolean(whatsAppSessionId))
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
      setMailboxOpen(false)
      onClose()
      void navigate(`/comms/accounts/${encodeURIComponent(id)}`)
    } catch {
      // The mutation's error state renders under the form.
    }
  }

  return (
    <Dialog description={whatsappOpen ? undefined : t('accounts.add.lead')} onClose={onClose} open={open} size="lg"
      title={whatsappOpen ? t('whatsapp.title') : t('accounts.add.title')}>
      {whatsappOpen ? <WhatsAppConnectForm initialNumber={whatsAppInitialNumber} sessionId={whatsAppSessionId}
        onBack={() => whatsAppSessionId || startWithWhatsApp ? onClose() : setWhatsappOpen(false)}
        onSession={onWhatsAppSession ?? (async id => {
          onClose()
          await navigate(`/comms/accounts?whatsapp=${encodeURIComponent(id)}`)
        })}
        onConnected={onWhatsAppConnected ?? (id => {
          onClose(); void navigate(`/comms/accounts/${encodeURIComponent(id)}`)
        })} /> : webOpen ? (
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
          action={canManageNumbers ? (
            <button
              aria-expanded={webOpen}
              className="admin-button admin-button-primary admin-button-compact"
              data-testid="add-channel-web"
              onClick={() => setWebOpen((current) => !current)}
              type="button"
            >
              {t('accounts.add.webAction')}
            </button>
          ) : undefined}
          body={t('accounts.add.webDescription')}
          marks={<CommsProviderMark provider="web" size={20} />}
          note={canManageNumbers ? undefined : t('accounts.add.webAdminOnly')}
          testId="add-channel-web-card"
          title={t('accounts.add.web')}
        />
        <ChannelCard
          action={whatsappStatus.data?.configured && whatsappStatus.data.canManage ? <button
            className="admin-button admin-button-primary admin-button-compact" data-testid="add-channel-whatsapp-connect"
            onClick={() => setWhatsappOpen(true)} type="button">{t('accounts.add.connect')}</button> : undefined}
          body={t('accounts.add.whatsappDescription')}
          marks={<CommsProviderMark provider="whatsapp" size={20} />}
          note={whatsappStatus.data?.configured && !whatsappStatus.data.canManage ? t('whatsapp.adminOnly')
            : whatsappStatus.data?.configured === false ? t('whatsapp.notConfigured')
              : whatsappStatus.isError ? t('whatsapp.loadFailed') : undefined}
          testId="add-channel-whatsapp"
          title={t('accounts.add.whatsapp')}
        />
        <ChannelCard
          action={metaUnavailable ? undefined : (
            <button
              className="admin-button admin-button-primary admin-button-compact"
              data-testid="add-channel-meta"
              disabled={connect.busy}
              onClick={() => void connect.begin()}
              type="button"
            >
              {connect.busy ? t('accounts.add.metaOpening') : t('accounts.add.connect')}
            </button>
          )}
          body={t('accounts.add.metaDescription')}
          marks={<><CommsProviderMark provider="facebook" size={20} /><CommsProviderMark provider="instagram" size={20} /></>}
          note={metaUnavailable ? t('accounts.add.metaNotConfigured')
            : connect.error === 'failed' ? t('accounts.add.metaFailed') : undefined}
          testId="add-channel-meta-card"
          title={t('accounts.add.meta')}
        />
        <ChannelCard
          action={hasMailboxes ? (
            <button
              aria-expanded={mailboxOpen}
              className="admin-button admin-button-primary admin-button-compact"
              data-testid="add-channel-mailbox"
              onClick={() => setMailboxOpen((current) => !current)}
              type="button"
            >
              {t('accounts.add.mailboxChoose')}
            </button>
          ) : (
            <Link className="admin-button admin-button-secondary admin-button-compact" data-testid="add-channel-mailbox"
              onClick={onClose} to={ADD_EMAIL_ADDRESS_PATH}>
              {t('accounts.add.mailboxConnect')}
            </Link>
          )}
          body={t('accounts.add.mailboxDescription')}
          marks={<CommsProviderMark provider="email" size={20} />}
          note={hasMailboxes ? undefined : t('accounts.add.mailboxUnavailable')}
          testId="add-channel-email"
          title={t('accounts.add.mailbox')}
        />
        <ChannelCard
          action={smsDoorway === 'open' ? (
            <Link className="admin-button admin-button-secondary admin-button-compact" data-testid="add-channel-sms"
              onClick={onClose} to={PHONE_NUMBERS_PATH}>
              {t('accounts.add.smsAction')}
            </Link>
          ) : undefined}
          body={t('accounts.add.smsDescription')}
          marks={<CommsProviderMark provider="sms" size={20} />}
          note={smsDoorway === 'notConfigured' ? smsT('channel.notConfigured')
            : smsDoorway === 'adminOnly' ? smsT('channel.adminOnly') : undefined}
          testId="add-channel-sms-card"
          title={t('accounts.add.sms')}
        />
      </div>
      )}
      {mailboxOpen && hasMailboxes && !webOpen && !whatsappOpen ? (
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
          <p className="text-xs text-[color:var(--tx3)]">{t('accounts.enrollConsequence')}</p>
          <div className="flex justify-end pt-1">
            <button className="admin-button admin-button-primary" disabled={!selected || enroll.isPending} type="submit">
              {t('accounts.enroll')}
            </button>
          </div>
          {enroll.isError ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{t('accounts.enrollError')}</p> : null}
        </form>
      ) : null}
    </Dialog>
  )
}
