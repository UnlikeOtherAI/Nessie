import { useState, type FormEvent, type ReactNode } from 'react'
import { faChevronDown, faChevronRight, faChevronUp } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { CommsEndpointListResponse } from '@nessie/schemas'
import { ProviderMark } from '../../components/features/comms/ProviderMark'
import { Dialog } from '../../components/shared/Dialog'
import { Row, RowList } from '../../components/shared/RowList'
import { useCommsMetaStatus } from '../../facades/comms/meta'
import { useEnrollCommsEndpoint } from '../../facades/comms/management'
import { useMetaConnectFlow } from './useMetaConnectFlow'

const COMPANY_CONNECTIONS_PATH = '/admin/connections'

/** One width for both rows' marks, so the two titles start on the same line. */
const Marks = ({ children }: { children: ReactNode }) => (
  <span className="flex w-10 items-center justify-center gap-1">{children}</span>
)

const chevron = (icon: typeof faChevronRight) => (
  <FontAwesomeIcon aria-hidden className="h-3 w-3 text-[color:var(--tx3)]" icon={icon} />
)

/**
 * The one doorway for adding a Clients channel. Facebook & Instagram leaves
 * for Facebook's sign-in; a shared mailbox is chosen here, from the mailboxes
 * the team already connected, and opens its new channel once it is added.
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
  const navigate = useNavigate()
  const status = useCommsMetaStatus(open)
  const connect = useMetaConnectFlow()
  const enroll = useEnrollCommsEndpoint()
  const [mailboxOpen, setMailboxOpen] = useState(false)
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

  const metaSubtitle = metaUnavailable
    ? t('accounts.add.metaNotConfigured')
    : connect.busy ? t('accounts.add.metaOpening') : t('accounts.add.metaDescription')

  return (
    <Dialog onClose={onClose} open={open} title={t('accounts.add.title')}>
      <div className="space-y-3">
        <RowList label={t('accounts.add.title')}>
          <Row
            className={metaUnavailable ? 'opacity-60' : undefined}
            data={{ 'data-testid': 'add-channel-meta' }}
            disabled={metaUnavailable || connect.busy}
            leading={(
              <Marks>
                <ProviderMark decorative provider="facebook" size={18} />
                <ProviderMark decorative provider="instagram" size={18} />
              </Marks>
            )}
            onClick={metaUnavailable || connect.busy ? undefined : () => void connect.begin()}
            subtitle={<span className="whitespace-normal">{metaSubtitle}</span>}
            title={t('accounts.add.meta')}
            trailing={metaUnavailable || connect.busy ? undefined : chevron(faChevronRight)}
          />
          <Row
            data={{ 'data-testid': 'add-channel-mailbox' }}
            href={hasMailboxes ? undefined : COMPANY_CONNECTIONS_PATH}
            leading={<Marks><ProviderMark decorative provider="email" size={18} /></Marks>}
            onClick={hasMailboxes ? () => setMailboxOpen((current) => !current) : undefined}
            subtitle={(
              <span className="whitespace-normal">
                {hasMailboxes ? t('accounts.add.mailboxDescription') : t('accounts.add.mailboxUnavailable')}
              </span>
            )}
            title={t('accounts.add.mailbox')}
            trailing={chevron(hasMailboxes ? (mailboxOpen ? faChevronUp : faChevronDown) : faChevronRight)}
          />
        </RowList>
        {connect.error === 'failed' ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('accounts.add.metaFailed')}</p>
        ) : null}
        {mailboxOpen && hasMailboxes ? (
          <form className="space-y-2" onSubmit={(event) => void enrollMailbox(event)}>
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
      </div>
    </Dialog>
  )
}
