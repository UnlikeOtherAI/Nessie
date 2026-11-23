import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ConnectedMailAccountRecord } from '@nessie/schemas'

import { mailPath, useConnectedMailAccounts } from '../../../facades/mail/hooks'
import { MailProviderMark } from '../../shared/MailProviderMark'
import { Icon } from '../../primitives/icons'
import { EmptyState } from '../../shared/EmptyState'
import { QueryState } from '../../shared/QueryState'
import { Row, RowList } from '../../shared/RowList'
import { ScreenHeader } from '../../shared/ScreenHeader'
import { MailAiAppsDoorway } from '../paired-agents/MailAiAppsDoorway'
import { ConnectMailboxDialog } from './ConnectMailboxDialog'
import { mailboxProblem, mailboxProblemAction, mailboxProblemStatus } from '../../../facades/mail/mailbox-problem'
import { useOpenMailSettings } from '../../shared/useOpenMailSettings'

/**
 * `/mail`: every mailbox the person may read, each opening onto its mail, and
 * the way to connect another. With nothing connected it is the one sentence
 * that tells a mailbox read as yourself apart from the team's channels, and
 * the first step.
 */
export const ConnectedMailAccounts = () => {
  const { t } = useTranslation('mailConnections')
  const accounts = useConnectedMailAccounts()
  const [connecting, setConnecting] = useState(false)
  const connect = () => setConnecting(true)
  const hasAccounts = (accounts.data?.length ?? 0) > 0
  return (
    <div className="flex h-full flex-col">
      <ScreenHeader
        actions={hasAccounts ? [{
          id: 'connect-mailbox', label: t('mail.connectOwn'), onSelect: connect, primary: true, priority: 1,
        }] : []}
        title={t('mail.mail')}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-[var(--page-gutter)] py-5">
        <QueryState errorLabel={t('mail.loadAccountsError')} loadingLabel={t('mail.loadingAccounts')} query={accounts}>
          {() => hasAccounts ? (
            <div className="grid gap-8">
              <RowList label={t('mail.mailboxes')}>
                {accounts.data?.map((account) => (
                  <ConnectedMailAccountRow account={account} key={`${account.source}:${account.id}`} />
                ))}
              </RowList>
              <MailAiAppsDoorway kind="mailbox" />
            </div>
          ) : (
            <EmptyState
              action={(
                <button className="admin-button admin-button-primary admin-button-compact" onClick={connect} type="button">
                  {t('mail.connectOwn')}
                </button>
              )}
              title={t('mail.emptyTitle')}
            >
              {t('mail.noAccounts')}
            </EmptyState>
          )}
        </QueryState>
      </div>
      <ConnectMailboxDialog onClose={() => setConnecting(false)} open={connecting} />
    </div>
  )
}

/**
 * A readable mailbox is one link to its mail. One that cannot be read says
 * why where its chevron would be, with the button that fixes it, rather than
 * opening onto a page that can only repeat the problem.
 */
const ConnectedMailAccountRow = ({ account }: { account: ConnectedMailAccountRecord }) => {
  const { t } = useTranslation('mailConnections')
  const openMailSettings = useOpenMailSettings()
  const problem = mailboxProblem(account)
  const details = [
    account.address !== account.label ? account.address : null,
    t(account.scope === 'personal' ? 'mail.scopePersonal' : 'mail.scopeShared'),
  ].filter(Boolean).join(' · ')
  const leading = <MailProviderMark address={account.address} labelled size={28} source={account.source} />
  if (!problem) {
    return (
      <Row
        href={mailPath({ accountId: account.id, source: account.source })}
        leading={leading}
        subtitle={details}
        title={account.label}
        trailing={<Icon className="text-[color:var(--tx3)]" name="chevronRight" size="sm" />}
      />
    )
  }
  return (
    <Row
      leading={leading}
      subtitle={details}
      title={account.label}
      trailing={(
        <>
          <span className="hidden text-xs font-medium text-[color:var(--warning-text)] sm:inline">
            {mailboxProblemStatus(problem, t)}
          </span>
          <button
            aria-label={`${mailboxProblemAction(problem, t)} · ${account.label}`}
            className="admin-button admin-button-secondary admin-button-compact"
            onClick={() => openMailSettings(account)}
            type="button"
          >
            {mailboxProblemAction(problem, t)}
          </button>
        </>
      )}
    >
      <span className="mt-0.5 block truncate text-xs text-[color:var(--warning-text)] sm:hidden">
        {mailboxProblemStatus(problem, t)}
      </span>
    </Row>
  )
}
