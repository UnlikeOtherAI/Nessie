import type { AccountDetail, AccountRecord } from '@nessie/schemas'
import { Link, useNavigate, useParams } from 'react-router-dom'

import { AccountStatusPill } from '../../components/features/accounts/AccountStatusPill'
import { AccountUsedIn } from '../../components/features/accounts/AccountUsedIn'
import { AllowAgents } from '../../components/features/accounts/AllowAgents'
import { CheckAccess } from '../../components/features/accounts/CheckAccess'
import { ownerLine } from '../../components/features/accounts/account-presentation'
import { CloudBrowserPanel } from '../../components/features/browser-cloud/CloudBrowserPanel'
import { MailboxAccountControls } from '../../components/features/mailbox-connections/MailboxAccountControls'
import { Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { useAccount } from '../../facades/accounts/hooks'
import { useCommsConnections } from '../../facades/connections/hooks'
import { useMailboxConnections } from '../../facades/mailbox-connections/hooks'
import { ORGANISATION_SCOPE, teamScopedPath } from '../../lib/admin-scope'
import { AiPlanAccountControls } from './connections/AiPlanAccountControls'
import { CommsAccountSections } from './connections/CommsAccountSections'
import { TicketsAccountControls } from './connections/TicketsAccountControls'
import { connectedAccountsPath, type ConnectionTab } from './connections/connection-tabs'

/**
 * One account's page (plan §6.7), whatever it is: its status in the five
 * words, its own controls, Agents with access, Check access and Used in.
 * A person's own account opens under Your settings (`/settings/accounts/:id`),
 * a team's or the company's under Company connections
 * (`/admin/connections/:id`); the page is one component either way.
 */

type Home = 'personal' | 'company'

const rawId = (account: Pick<AccountRecord, 'id'>): string => account.id.slice(account.id.indexOf(':') + 1)

const TAB_FOR_PURPOSE: Record<AccountRecord['purpose'], ConnectionTab> = {
  ai: 'ai',
  apps: 'apps',
  browsers: 'browsers',
  chat: 'chat',
  mail: 'mail',
  tickets: 'tickets',
}

/** Where Back returns: the tab or the scope that lists this account. */
const listPath = (home: Home, account: AccountRecord | undefined): string => {
  if (home === 'personal') return connectedAccountsPath(account ? TAB_FOR_PURPOSE[account.purpose] : 'mail')
  if (account?.owner.kind === 'team') return teamScopedPath('/admin/connections', account.owner.teamId)
  return `/admin/connections?scope=${ORGANISATION_SCOPE}`
}

const CommsKind = ({ account }: { account: AccountRecord }) => {
  const connections = useCommsConnections()
  const connection = (connections.data?.connections ?? []).find((row) => row.id === rawId(account))
  return connection ? <CommsAccountSections connection={connection} /> : null
}

const MailboxKind = ({ account, onGone }: { account: AccountRecord; onGone: () => void }) => {
  const connections = useMailboxConnections()
  const connection = (connections.data?.connections ?? []).find((row) => row.id === rawId(account))
  return connection ? (
    <Section title="Status and actions">
      <MailboxAccountControls
        canManage={account.agents.canManage}
        connection={connection}
        onDisconnected={onGone}
      />
    </Section>
  ) : null
}

const KindSections = ({ account, onGone }: { account: AccountRecord; onGone: () => void }) => {
  switch (account.kind) {
    case 'comms':
      return <CommsKind account={account} />
    case 'mailbox':
      return <MailboxKind account={account} onGone={onGone} />
    case 'tickets':
      return (
        <Section title="Status and actions">
          <TicketsAccountControls connectionId={rawId(account)} onRemoved={onGone} />
        </Section>
      )
    case 'ai-plan':
      return (
        <Section title="Status and actions">
          <AiPlanAccountControls onDisconnected={onGone} subscriptionId={rawId(account)} />
        </Section>
      )
    case 'browser':
      // The account's key, the lock that stops a level below overriding it and
      // its home page are one scope's settings, drawn by the one panel.
      return (
        <CloudBrowserPanel
          scope={account.scope === 'person' ? 'user' : account.scope === 'team' ? 'team' : 'organization'}
          teamId={account.owner.kind === 'team' ? account.owner.teamId : null}
        />
      )
    case 'app':
      return (
        <Section title="Status and actions">
          <p className="text-sm text-[color:var(--tx2)]">
            Connected for you alone. Signing in again, its capabilities and disconnecting are on the app’s page.
          </p>
          <Link
            className="text-sm font-medium text-[color:var(--lnk)] hover:underline"
            to={`/admin/apps/${encodeURIComponent(account.service)}?tab=accounts`}
          >
            Open {account.serviceName}
          </Link>
        </Section>
      )
  }
}

const AccountBody = ({ detail, onGone }: { detail: AccountDetail; onGone: () => void }) => {
  const { account, usedIn } = detail
  return (
    <div className="grid gap-8">
      {account.status.word === 'connected' ? null : (
        <p className="text-sm font-medium text-[color:var(--tx)]" role="status">{account.status.sentence}</p>
      )}
      <KindSections account={account} onGone={onGone} />
      <Section
        description="The one place that decides which agents may use this account."
        title="Agents with access"
      >
        <AllowAgents accountId={account.id} />
      </Section>
      {account.agents.rule === 'not_used' ? null : (
        <Section
          description="Pick an agent and where it is asked from, and see each step it takes."
          title="Check access"
        >
          <CheckAccess accountId={account.id} />
        </Section>
      )}
      <Section description="What stops working if this account goes." title="Used in">
        <AccountUsedIn usedIn={usedIn} />
      </Section>
    </div>
  )
}

export const AccountPage = ({ home }: { home: Home }) => {
  const navigate = useNavigate()
  const { accountId } = useParams<{ accountId?: string }>()
  const detail = useAccount(accountId ?? null)
  const account = detail.data?.account
  const back = () => void navigate(listPath(home, account))
  const header = {
    backLabel: home === 'personal' ? 'Back to Connected accounts' : 'Back to Company connections',
    eyebrow: home === 'personal' ? 'Connected accounts' : 'Company connections',
    onBack: back,
  }

  if (!detail.data || !account) {
    // The header is rendered here too: loading, failure and not-found are
    // states of this screen, and a phone with no header has no Back at all.
    return (
      <SettingsPanel {...header} title="Account">
        <QueryState
          className="py-12"
          emptyLabel="This account could not be found. It may already have been disconnected."
          errorLabel="Could not load this account."
          isEmpty
          loadingLabel="Loading account…"
          query={detail}
        >
          {() => null}
        </QueryState>
      </SettingsPanel>
    )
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
