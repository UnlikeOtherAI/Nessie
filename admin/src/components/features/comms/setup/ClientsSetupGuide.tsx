import type { CommsEndpoint } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import { Icon } from '../../../primitives/icons'
import { SetupStep } from '../../../shared/SetupStep'
import { CommsProviderMark } from '../../../shared/CommsProviderMark'

export type ClientsSetupGuideProps = {
  /** The reader may add a channel (an organisation administrator). */
  canAddChannel: boolean
  channels: ReadonlyArray<Pick<CommsEndpoint, 'id' | 'label' | 'provider'>>
  /** A shared mailbox is connected and waiting to become a channel. */
  mailboxesAvailable: boolean
  /** Website chats created and not yet seen on a website: set-up still to finish. */
  waitingWebsiteChats?: ReadonlyArray<Pick<CommsEndpoint, 'id' | 'label'>>
  onAddChannel: () => void
}

/**
 * How Clients gets set up, as the two things a person does: connect a
 * channel and decide who answers it
 * (docs/plans/2026-09-28-comms/dashboard.md §7). It stands where the
 * Dashboard's cards will be until a channel exists, and each step ends in
 * the control that does it — or says who can, when the reader cannot.
 */
export const ClientsSetupGuide = ({
  canAddChannel, channels, mailboxesAvailable, onAddChannel,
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

    </div>
  )
}
