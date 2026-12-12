import { useOpenRoute } from '../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../navigation/usePersonalSettingsPath'
import { RedirectRoute } from '../../navigation/RedirectRoute'
import type { AccountDetail, AccountRecord } from '@nessie/schemas'
import { Link, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { lazyDoorway } from '../../lib/lazy-doorway'
import { AccountStatusPill } from '../../components/features/accounts/AccountStatusPill'
import { AccountUsedIn } from '../../components/features/accounts/AccountUsedIn'
import { AllowAgents } from '../../components/features/accounts/AllowAgents'
import { CheckAccess } from '../../components/features/accounts/CheckAccess'
import { ownerLine } from '../../components/features/accounts/account-presentation'
import { EMAIL_ADDRESSES_PATH } from '../../components/features/email-addresses/email-address-paths'
import { MailAiAppsDoorway } from '../../components/features/paired-agents/MailAiAppsDoorway'
import { Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useAccount, useAccessCheckCapability } from '../../facades/accounts/hooks'
import { useCommsConnections } from '../../facades/connections/hooks'
import { useMailboxConnections } from '../../facades/mailbox-connections/hooks'
import { connectedAccountsPath, type ConnectionTab } from '../../facades/connections/connection-tabs'

const MailAutomationSettings = lazyDoorway(
  () => import('../../components/features/accounts/MailAutomationSettings')
    .then((module) => ({ default: module.MailAutomationSettings })),
)
const MailSyncSettings = lazyDoorway(
  () => import('../../components/features/accounts/MailSyncSettings')
    .then((module) => ({ default: module.MailSyncSettings })),
)
const AccountSignatureSettings = lazyDoorway(
  () => import('../../components/features/email-signatures/AccountSignatureSettings')
    .then((module) => ({ default: module.AccountSignatureSettings })),
)
const GmailTransferRequests = lazyDoorway(
  () => import('../../components/features/mailbox-connections/GmailTransferRequests')
    .then((module) => ({ default: module.GmailTransferRequests })),
)
const ShareMailbox = lazyDoorway(
  () => import('../../components/features/mailbox-connections/ShareMailbox')
    .then((module) => ({ default: module.ShareMailbox })),
)
const CloudBrowserPanel = lazyDoorway(
  () => import('../../components/features/browser-cloud/CloudBrowserPanel')
    .then((module) => ({ default: module.CloudBrowserPanel })),
)
const MailboxAccountControls = lazyDoorway(
  () => import('../../components/features/mailbox-connections/MailboxAccountControls')
    .then((module) => ({ default: module.MailboxAccountControls })),
)
const AiPlanAccountControls = lazyDoorway(
  () => import('./connections/AiPlanAccountControls')
    .then((module) => ({ default: module.AiPlanAccountControls })),
)
const CommsAccountSections = lazyDoorway(
  () => import('./connections/CommsAccountSections')
    .then((module) => ({ default: module.CommsAccountSections })),
)
const TicketsAccountControls = lazyDoorway(
  () => import('./connections/TicketsAccountControls')
    .then((module) => ({ default: module.TicketsAccountControls })),
)

/**
 * One account's page (plan §6.7), whatever it is: its status in the five
 * words, its own controls, Agents with access, Check access and Used in.
 * A person's own account opens under Your settings (`/settings/accounts/<kind>:<id>`),
 * a team's or the company's under Company connections
 * (`/admin/connections/<kind>:<id>`), and a team's email address under
 * Email addresses (`/admin/email-addresses/mailbox:<id>`); the page is one
 * component either way.
 */

type Home = 'personal' | 'company' | 'google' | 'email'

/** Each home's Back and eyebrow: the list that holds the account. */
const HOME_COPY: Record<Home, { back: string; eyebrow: string }> = {
  company: { back: 'accountPage.backCompany', eyebrow: 'accountPage.companyConnections' },
  email: { back: 'emailAddresses.back', eyebrow: 'emailAddresses.title' },
  google: { back: 'googlePage.back', eyebrow: 'googlePage.title' },
  personal: { back: 'accountPage.backConnected', eyebrow: 'accountPage.connectedAccounts' },
}

const rawId = (account: Pick<AccountRecord, 'id'>): string => account.id.slice(account.id.indexOf(':') + 1)

const TAB_FOR_PURPOSE: Record<AccountRecord['purpose'], ConnectionTab> = {
  ai: 'ai',
  apps: 'apps',
  browsers: 'browsers',
  chat: 'chat',
  mail: 'mail',
  tickets: 'tickets',
}

/** Where Back returns: the tab or the page that lists this account. */
const listPath = (home: Home, account: AccountRecord | undefined): string => {
  if (home === 'google') return '/settings/google'
  if (home === 'email') return EMAIL_ADDRESSES_PATH
  if (home === 'personal') return connectedAccountsPath(account ? TAB_FOR_PURPOSE[account.purpose] : 'mail')
  return '/admin/connections'
}

const CommsKind = ({ account }: { account: AccountRecord }) => {
  const connections = useCommsConnections()
  const connection = (connections.data?.connections ?? []).find((row) => row.id === rawId(account))
  return connection ? <CommsAccountSections connection={connection} /> : null
}

const MailboxKind = ({ account, onGone }: { account: AccountRecord; onGone: () => void }) => {
  const { t } = useTranslation('settingsConnections')
  const connections = useMailboxConnections()
  const connection = (connections.data?.connections ?? []).find((row) => row.id === rawId(account))
  return connection ? (
    <Section title={t('accountPage.statusActions')}>
      <MailboxAccountControls
        canManage={account.agents.canManage}
        connection={connection}
        onDisconnected={onGone}
      />
    </Section>
  ) : null
}

const KindSections = ({ account, onGone }: { account: AccountRecord; onGone: () => void }) => {
  const { t } = useTranslation('settingsConnections')
  switch (account.kind) {
    case 'comms':
      return <CommsKind account={account} />
    case 'mailbox':
      return <MailboxKind account={account} onGone={onGone} />
    case 'tickets':
      return (
        <Section title={t('accountPage.statusActions')}>
          <TicketsAccountControls connectionId={rawId(account)} onRemoved={onGone} />
        </Section>
      )
    case 'ai-plan':
      return (
        <Section title={t('accountPage.statusActions')}>
          <AiPlanAccountControls onDisconnected={onGone} subscriptionId={rawId(account)} />
        </Section>
      )
    case 'browser':
      // The account's key, the lock that stops a level below overriding it and
      // its home page are one scope's settings, drawn by the one panel.
      return (
        <CloudBrowserPanel
          levels={[{
            scope: account.scope === 'person' ? 'user' : account.scope === 'team' ? 'team' : 'organization',
            teamId: account.owner.kind === 'team' ? account.owner.teamId : null,
          }]}
        />
      )
    case 'app':
      return (
        <Section title={t('accountPage.statusActions')}>
          <p className="text-sm text-[color:var(--tx2)]">{t('accountPage.connectedPersonal')}</p>
          <Link
            className="text-sm font-medium text-[color:var(--lnk)] hover:underline"
            to={`/admin/apps/${encodeURIComponent(account.service)}?tab=accounts`}
          >
            {t('accountPage.open', { name: account.serviceName })}
          </Link>
        </Section>
      )
  }
}

const AccountBody = ({ detail, onGone }: { detail: AccountDetail; onGone: () => void }) => {
  const { t } = useTranslation('settingsConnections')
  const { account, usedIn } = detail
  const capability = useAccessCheckCapability()
  const canCheckAccess = capability.data?.allowed === true && !capability.isError
  return (
    <div className="grid gap-8">
      {account.status.word === 'connected' ? null : (
        <p className="text-sm font-medium text-[color:var(--tx)]" role="status">{account.status.sentence}</p>
      )}
      <KindSections account={account} onGone={onGone} />
      {account.scope === 'person' && (account.service === 'google'
        || account.kind === 'mailbox' && account.actions.includes('open_mail')) && (
        <ShareMailbox key={account.id} source={{ kind: account.service === 'google' ? 'gmail' : 'mailbox',
          id: rawId(account), address: account.label }} />
      )}
      {account.service === 'google' && account.actions.includes('open_mail') && (
        <GmailTransferRequests source={{ id: rawId(account), address: account.label }} />
      )}
      {/* Only a mailbox with a live reader can be offered to an AI app. */}
      {account.actions.includes('open_mail') && (account.kind === 'mailbox' || account.service === 'google') && (
        <MailAiAppsDoorway kind="mailbox" />
      )}
      {account.purpose === 'mail' && (account.kind === 'comms' || account.kind === 'mailbox')
        ? (
          <>
            <MailAutomationSettings accountId={account.id} />
            <MailSyncSettings accountId={account.id} />
            <AccountSignatureSettings accountId={account.id} address={account.label} />
          </>
        ) : null}
      {/* The component's own first line states the account's rule. */}
      <Section title={t('accountPage.agents')}>
        <AllowAgents accountId={account.id} />
      </Section>
      {!canCheckAccess || account.agents.rule === 'not_used' ? null : (
        <Section
          description={t('accountPage.checkAccessDescription')}
          title={t('accountPage.checkAccess')}
        >
          <CheckAccess accountId={account.id} />
        </Section>
      )}
      <Section description={t('accountPage.usedInDescription')} title={t('accountPage.usedIn')}>
        <AccountUsedIn usedIn={usedIn} />
      </Section>
    </div>
  )
}

export const AccountPage = ({ home }: { home: Home }) => {
  const { t } = useTranslation('settingsConnections')
  const navigate = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const { accountId } = useParams<{ accountId?: string }>()
  const detail = useAccount(accountId ?? null)
  const account = detail.data?.account
  const back = () => void navigate(settingsPath(listPath(home, account)))
  const header = {
    backLabel: t(HOME_COPY[home].back),
    eyebrow: t(HOME_COPY[home].eyebrow),
    onBack: back,
  }

  if (!detail.data || !account) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel {...header} pending={detail.isLoading} title={t('accountPage.title')}>
        <QueryState loadingVariant="detail"
          className="py-12"
          emptyLabel={t('accountPage.notFound')}
          errorLabel={t('accountPage.loadError')}
          isEmpty
          loadingLabel={t('accountPage.loading')}
          query={detail}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
  }

  if (home === 'personal' && account.kind === 'comms' && account.service === 'google') {
    return <RedirectRoute to={settingsPath(`/settings/google/${account.id}`)} />
  }

  return (
    <SettingsPanel
      {...header}
      subtitle={(
        <div className="flex flex-wrap items-center gap-2">
          <AccountStatusPill status={account.status} />
          <p className="text-sm text-[color:var(--tx3)]">
            {[account.serviceName, account.detail, ownerLine(account)].filter(Boolean).join(' · ')}
          </p>
        </div>
      )}
      title={account.label}
    >
      <AccountBody detail={detail.data} onGone={back} />
    </SettingsPanel>
  )
}

/** A person's own account, under Your settings. */
export const PersonalAccountPage = () => <AccountPage home="personal" />

/** A team's or the company's account, under Company connections. */
export const CompanyAccountPage = () => <AccountPage home="company" />

export const GoogleAccountPage = () => <AccountPage home="google" />

/** A team's email address, under Admin › Email addresses. */
export const EmailAddressAccountPage = () => <AccountPage home="email" />
