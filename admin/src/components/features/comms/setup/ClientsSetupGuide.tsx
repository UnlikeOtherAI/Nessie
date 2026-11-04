import type { CommsEndpoint } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { SetupStep } from '../../../shared/SetupStep'
import { CommsProviderMark } from '../CommsProviderMark'

export type ClientsRecordsState = {
  /** Whether Nessie's own records can be chosen in one press from here. */
  canUseNessie: boolean
  /** Why the last press was refused, in a sentence, or nothing. */
  failure: string | null
  pending: boolean
  provider: 'deepcrm' | 'hubspot' | null
}

export type ClientsSetupGuideProps = {
  /** The reader may add a channel (an organisation administrator). */
  canAddChannel: boolean
  /** The reader may choose where the active team's records are kept. */
  canConfigureRecords: boolean
  channels: ReadonlyArray<Pick<CommsEndpoint, 'id' | 'label' | 'provider'>>
  /** A shared mailbox is connected and waiting to become a channel. */
  mailboxesAvailable: boolean
  /** Website chats created and not yet seen on a website: set-up still to finish. */
  waitingWebsiteChats?: ReadonlyArray<Pick<CommsEndpoint, 'id' | 'label'>>
  onAddChannel: () => void
  onUseNessieRecords: () => void
  records: ClientsRecordsState
}

const PROVIDER_LABELS = { deepcrm: 'nessie', hubspot: 'hubspot' } as const

/**
 * How Clients gets set up, as the three things a person does: connect a
 * channel, decide who answers it, keep the customers' records somewhere
 * (docs/plans/2026-09-28-comms/dashboard.md §7). It stands where the
 * Dashboard's cards will be until a channel exists, and each step ends in
 * the control that does it — or says who can, when the reader cannot.
 */
export const ClientsSetupGuide = ({
  canAddChannel, canConfigureRecords, channels, mailboxesAvailable, onAddChannel, onUseNessieRecords, records,
  waitingWebsiteChats = [],
}: ClientsSetupGuideProps) => {
  const { t } = useTranslation('comms')
  const first = channels[0]
  return (
    <div className="grid max-w-3xl gap-8" data-testid="clients-setup-guide">
      <p className="text-base text-[color:var(--tx)]">{t('setup.guide.lead')}</p>

      <SetupStep done={channels.length > 0} number={1} testId="clients-setup-channel" title={t('setup.guide.channel.title')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.channel.body')}</p>
        {channels.length > 0 ? (
          <ul className="grid gap-1.5 text-sm text-[color:var(--tx)]">
            {channels.map((channel) => (
              <li className="flex items-center gap-2" key={channel.id}>
                <CommsProviderMark labelled provider={channel.provider} size={16} />
                <span className="truncate">{channel.label}</span>
              </li>
            ))}
          </ul>
        ) : null}
        {waitingWebsiteChats.length > 0 ? (
          <ul className="grid gap-1.5 text-sm text-[color:var(--tx2)]" data-testid="clients-setup-waiting-website-chats">
            {waitingWebsiteChats.map((channel) => (
              <li className="flex flex-wrap items-center gap-2" key={channel.id}>
                <CommsProviderMark labelled provider="web" size={16} />
                <span>{t('setup.guide.channel.webWaiting', { label: channel.label })}</span>
                <Link className="text-[color:var(--lnk)] hover:underline" to={`/comms/accounts/${encodeURIComponent(channel.id)}`}>
                  {t('setup.guide.channel.webFinish')}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        {canAddChannel ? (
          <div className="grid justify-items-start gap-2">
            <button
              className={`admin-button ${channels.length > 0 ? 'admin-button-secondary' : 'admin-button-primary'}`}
              onClick={onAddChannel}
              type="button"
            >
              <Icon name="plus" size="sm" />
              {t('setup.guide.channel.add')}
            </button>
            {!mailboxesAvailable ? (
              <p className="text-sm text-[color:var(--tx2)]">
                {t('setup.guide.channel.mailboxFirst')}{' '}
                <Link className="text-[color:var(--lnk)] hover:underline" to="/admin/connections">
                  {t('setup.guide.channel.companyConnections')}
                </Link>
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.channel.askAdmin')}</p>
        )}
      </SetupStep>

      <SetupStep number={2} testId="clients-setup-answer" title={t('setup.guide.answer.title')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.answer.body')}</p>
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.answer.services')}</p>
        <div className="flex flex-wrap items-center gap-2">
          {first ? (
            <Link className="admin-button admin-button-primary" to={`/comms/accounts/${encodeURIComponent(first.id)}`}>
              {t('setup.guide.answer.open', { channel: first.label })}
            </Link>
          ) : null}
          <Link className="admin-button admin-button-secondary" to="/knowledge-base">
            <Icon name="book" size="sm" />
            {t('setup.guide.answer.docs')}
          </Link>
          <Link className="admin-button admin-button-secondary" to="/comms/saved-replies">
            <Icon name="savedReplies" size="sm" />
            {t('setup.guide.answer.replies')}
          </Link>
        </div>
        {!first ? <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.answer.perChannel')}</p> : null}
      </SetupStep>

      <SetupStep done={records.provider !== null} number={3} testId="clients-setup-records" title={t('setup.guide.records.title')}>
        <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.records.body')}</p>
        {records.provider ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-[color:var(--tx)]">
            <span>{t('setup.guide.records.ready', { provider: t(`setup.guide.records.providers.${PROVIDER_LABELS[records.provider]}`) })}</span>
            <Link className="text-[color:var(--lnk)] hover:underline" to="/comms/crm-settings">
              {t('setup.guide.records.open')}
            </Link>
          </div>
        ) : canConfigureRecords ? (
          <div className="grid justify-items-start gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {records.canUseNessie ? (
                <button
                  className="admin-button admin-button-primary"
                  data-testid="clients-setup-use-nessie-records"
                  disabled={records.pending}
                  onClick={onUseNessieRecords}
                  type="button"
                >
                  {records.pending ? t('setup.guide.records.saving') : t('setup.guide.records.useNessie')}
                </button>
              ) : null}
              <Link
                className={`admin-button ${records.canUseNessie ? 'admin-button-secondary' : 'admin-button-primary'}`}
                to="/comms/crm-settings?provider=hubspot"
              >
                {t('setup.guide.records.useHubSpot')}
              </Link>
            </div>
            {records.failure ? (
              <Notice role="alert" size="sm" tone="danger">
                {records.failure}{' '}
                <Link className="underline" to="/comms/crm-settings">{t('setup.guide.records.open')}</Link>
              </Notice>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-[color:var(--tx2)]">{t('setup.guide.records.askAdmin')}</p>
        )}
      </SetupStep>
    </div>
  )
}
