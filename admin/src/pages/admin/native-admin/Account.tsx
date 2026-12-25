import { parseListedAccountId, type AccountDetail } from '@nessie/schemas'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useAccessCheckCapability, useAccount } from '../../../facades/accounts/hooks'
import type { PrivateMailSource } from '../../../facades/mailbox-connections/sharing'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { RedirectRoute } from '../../../navigation/RedirectRoute'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePersonalSettingsPath } from '../../../navigation/usePersonalSettingsPath'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { listPath, rawId, type Home } from '../../../components/features/accounts/account-paths'
import { agentsSummary, ownerLine, statusWordLabel } from '../../../components/features/accounts/account-presentation'
import { useOpenPrograms } from '../../../components/features/paired-agents/MailAiAppsDoorway'
import { AccountAgents, AccountCheck, useAccountLinks } from './AccountAccess'
import { CommsConnection, Tickets } from './AccountConnections'
import { AccountAutomation, AccountSync } from './AccountMail'
import { AccountPlan } from './AccountPlan'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { GoogleTransfers, Sharing } from './AccountSharing'
import { AccountSignature } from './AccountSignature'
import { AdminContent, useAdminList } from './AdminContent'
import { BrowserHome } from './BrowserHome'
import { MailboxSettings } from './MailboxSettings'

type Part = 'agents' | 'check' | 'automation' | 'sync' | 'signature' | 'transfer'

export default function Account({ publish }: AdminPublisher) {
  const { pathname, search } = useLocation()
  const { t } = useTranslation('settingsConnections')
  const { me } = useAuthSession()
  const settingsPath = usePersonalSettingsPath()
  const { state } = useAdminList()
  const home: Home = pathname.startsWith('/admin/email-addresses/') ? 'email'
    : pathname.startsWith('/admin/connections/') ? 'company'
      : /^\/(?:admin\/personal|settings)\/google\//.test(pathname) ? 'google' : 'personal'
  const id = pathname.split('/').at(-1)?.replace(/%3a/i, ':') ?? ''
  const query = useAccount(parseListedAccountId(id) ? id : null)
  const detail = query.data
  const account = detail?.account
  const pending = state(query, t('accountPage.loadError'))
  const title = t('accountPage.title')
  if (pending) return <AdminContent publish={publish} title={title} items={pending} />
  if (!detail || !account || account.id !== id || (account.owner.kind === 'team'
    && account.owner.teamId !== me?.context.teamId)) {
    return <AdminContent publish={publish} title={title}
      items={[{ id: 'missing', kind: 'empty', label: t('accountPage.notFound') }]} />
  }
  if (home === 'personal' && account.kind === 'comms' && account.service === 'google') {
    return <RedirectRoute to={settingsPath('/settings/google/' + account.id + search)} />
  }
  return <Detail key={[me?.user.id, me?.context.teamId, id].join('/')} home={home} detail={detail} publish={publish} />
}

function Detail({ publish, detail, home }: AdminPublisher & { detail: AccountDetail; home: Home }) {
  const { t } = useTranslation('settingsConnections')
  const { t: signatures } = useTranslation('emailSignatures')
  const { t: settings } = useTranslation('settings')
  const { t: common } = useTranslation('common')
  const settingsPath = usePersonalSettingsPath()
  const open = useOpenRoute()
  const programs = useOpenPrograms()
  const check = useAccessCheckCapability()
  const [part, select] = useState<Part>()
  const [reviewed, markReviewed] = useState(false)
  const used = useAccountLinks(detail.usedIn)
  const { account } = detail
  const { id: accountId, label: address, kind, service, actions, scope } = account
  const connectionId = rawId(account)
  const google = kind === 'comms' && service === 'google'
  const mail = account.purpose === 'mail' && (kind === 'comms' || kind === 'mailbox')
  const reader = actions.includes('open_mail')
  const transfer = google && reader
  const canShare = scope === 'person' && (google || (kind === 'mailbox' && reader))
  const canCheck = check.data?.allowed === true && !check.isError && account.agents.rule !== 'not_used'
  const source: PrivateMailSource = { id: connectionId, address, kind: google ? 'gmail' : 'mailbox' }
  const onGone = () => void open(settingsPath(listPath(home, account)), { replace: true })
  const items: AdminItem[] = [{
    id: 'account', kind: 'row', label: account.serviceName, meta: statusWordLabel(account.status.word),
    detail: [account.detail, ownerLine(account)].filter(Boolean).join(' · '),
  }]
  if (account.status.word !== 'connected') items.push({ id: 'status-notice', kind: 'notice',
    label: account.status.sentence, tone: 'warning' })
  const frame = { title: address, items, publish }
  const section = useAccountSection(frame)
  const close = () => select(undefined)
  const labels: Record<Part, string> = {
    agents: t('accountPage.agents'), check: t('accountPage.checkAccess'), transfer: t('mailboxTransfer.open'),
    automation: t('mailAutomation.title'), sync: t('mailSync.title'), signature: signatures('mailbox.title'),
  }
  const link = (id: Part, detail?: string) => items.push({ id, kind: 'row', label: labels[id], detail, run: () => select(id) })
  if (mail) {
    link('automation', t('mailAutomation.description'))
    link('sync', t('mailSync.description'))
    link('signature')
  }
  if (transfer) link('transfer')
  if (reader && (google || kind === 'mailbox')) items.push({ id: 'programs', kind: 'row',
    label: settings('pairedAgents.mailDoorway.title'), detail: settings('pairedAgents.mailDoorway.mailbox'), run: programs },
  { id: 'guide', kind: 'button', label: common('helpRail.guide'), run: () => void openExternalUrl('https://nessie.works/docs/connect') })
  link('agents', agentsSummary(account))
  if (canCheck) link('check', t('accountPage.checkAccessDescription'))
  items.push({ id: 'used', kind: 'row', label: t('accountPage.usedIn'), detail: t('accountPage.usedInDescription') }, ...used)
  if (part) {
    const inner = section(labels[part], close)
    if (part === 'agents') return <AccountAgents {...inner} accountId={accountId} />
    if (part === 'check' && canCheck) return <AccountCheck {...inner} target={{ accountId }} />
    if (part === 'automation' && mail) return <AccountAutomation {...inner} accountId={accountId} />
    if (part === 'sync' && mail) return <AccountSync {...inner} accountId={accountId} />
    if (part === 'signature' && mail) return <AccountSignature {...inner} accountId={accountId} address={address} />
    if (part === 'transfer' && transfer) return <GoogleTransfers {...inner} source={source} />
  }
  const controls = (content: AccountFrame, permissions = false): ReactElement => {
    switch (kind) {
      case 'comms': return <CommsConnection {...content} connectionId={connectionId} permissions={permissions} />
      case 'tickets': return <Tickets {...content} connectionId={connectionId} onGone={onGone} />
      case 'ai-plan': return <AccountPlan {...content} subscriptionId={connectionId} onGone={onGone} />
      case 'mailbox': return <MailboxSettings {...content} connectionId={connectionId}
        canManage={account.agents.canManage} onGone={onGone} />
      case 'browser': return <BrowserHome {...content} levels={[{
        scope: scope === 'person' ? 'user' : scope === 'team' ? 'team' : 'organization',
        teamId: account.owner.kind === 'team' ? account.owner.teamId : null,
      }]} />
      case 'app': return <AdminContent {...content} items={[...content.items, {
        id: 'app', kind: 'row', label: t('accountPage.open', { name: account.serviceName }),
        detail: t('accountPage.connectedPersonal'), run: () => void open('/admin/apps/' + encodeURIComponent(service) + '?tab=accounts'),
      }]} />
    }
  }
  return canShare ? <Sharing {...frame} source={source} reviewed={reviewed}
    onDismiss={() => markReviewed(true)}>{controls}</Sharing> : controls(frame)
}
