import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { teamAccountsScope, useAccounts } from '../../../facades/accounts/hooks'
import { useIsOrganizationAdmin } from '../../../facades/auth/hooks'
import { useSignatureCatalog } from '../../../facades/email-signature/hooks'
import { useSessionTeam } from '../../../facades/projects/hooks'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useTabParam } from '../../../navigation/useTabParam'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { ADD_EMAIL_ADDRESS_PATH, emailAddressPath } from '../../../components/features/email-addresses/email-address-paths'
import { useAccountRows } from './AccountRows'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { CompanySignature } from './CompanySignature'
import { ConnectMailbox } from './ConnectMailbox'
import { ConsentPicker } from './ConsentPicker'

const tabs = ['addresses', 'signature'] as const

export default function EmailAddresses({ publish }: AdminPublisher) {
  const { me } = useAuthSession()
  const { t: accountsT } = useTranslation('settingsConnections')
  const admin = useIsOrganizationAdmin()
  const team = useSessionTeam()
  const teamId = me?.context.teamId
  const canManage = admin && Boolean(teamId)
  const catalog = useSignatureCatalog()
  const showSignatures = admin || catalog.data?.canManageTeam
  const [tab, select] = useTabParam('tab', showSignatures || catalog.isPending ? tabs : ['addresses'], 'addresses')
  const title = accountsT('emailAddresses.title')
  const items: AdminItem[] = []
  if (canManage && team && team.id === teamId) items.push({ id: 'team', kind: 'notice',
    label: accountsT('emailAddresses.subtitle', { team: team.name }) })
  if (showSignatures) items.push({ id: 'tabs', kind: 'tabs', label: title, selected: tab,
    choices: tabs.map(id => ({ id, label: accountsT(`emailAddresses.tabs.${id}`), run: () => select(id) })) })
  const key = [me?.user.id, me?.context.organizationId, teamId].join('/')
  if (tab === 'signature') return <CompanySignature key={key} title={title} items={items} publish={publish} />
  return <Addresses key={key} title={title} items={items} publish={publish} teamId={canManage ? teamId : null} />
}

function Addresses({ teamId, ...frame }: AccountFrame & { teamId?: string | null }) {
  const { t: accountsT } = useTranslation('settingsConnections')
  const [connecting, show] = useState(false)
  const shared = useAccounts(teamId ? teamAccountsScope(teamId) : '', Boolean(teamId))
  const personal = useAccounts('me')
  const rows = useAccountRows()
  const { state } = useAdminList()
  const open = useOpenRoute()
  const items = [...frame.items]
  if (teamId) items.push({ id: 'add', kind: 'button', label: accountsT('emailAddresses.add'),
    primary: true, run: () => void open(ADD_EMAIL_ADDRESS_PATH) })
  items.push({ id: 'connect-personal', kind: 'button', label: accountsT('emailAddresses.connectPersonal'),
    primary: !teamId, run: () => show(true) })
  const pending = state({
    isPending: personal.isPending || (!!teamId && shared.isPending),
    isError: personal.isError || (!!teamId && shared.isError),
    refetch: () => { void personal.refetch(); if (teamId) void shared.refetch() },
  }, accountsT('emailAddresses.loadError'))
  const accounts = [...(teamId ? shared.data?.accounts ?? [] : []), ...(personal.data?.accounts ?? [])]
    .filter(row => row.purpose === 'mail' && (row.kind === 'mailbox' || row.kind === 'comms'))
  if (pending) items.push(...pending)
  else if (!accounts.length) items.push({ id: 'empty', kind: 'empty',
    label: accountsT(teamId ? 'emailAddresses.empty' : 'page.emailEmpty') })
  else items.push(...rows(accounts, emailAddressPath))
  items.push({ id: 'help', kind: 'row', label: accountsT('emailAddresses.helpTitle'),
    detail: accountsT(teamId ? 'emailAddresses.help' : 'emailAddresses.personalHelp') })
  if (connecting) return <PersonalMailbox {...frame} items={items} close={() => show(false)} />
  return <AdminContent {...frame} items={items} />
}

export function PersonalMailbox({ close, ...frame }: AccountFrame & { close: () => void }) {
  const [provider, choose] = useState<'gmail' | 'icloud' | 'other'>()
  const { t } = useTranslation('mailConnections')
  if (provider === 'gmail') return <ConsentPicker {...frame} provider="google"
    dialog={{ title: t('connect.gmailTitle'), close: () => choose(undefined) }} />
  if (provider) return <ConnectMailbox scope="user" initialProvider={provider === 'icloud' ? 'icloud' : undefined}
    onClose={close} publish={screen => frame.publish({ title: frame.title, items: frame.items,
      sheet: { title: screen.title, items: screen.items, close } })} />
  const items: AdminItem[] = [
    { id: 'question', kind: 'notice', label: t('connect.question') },
    { id: 'gmail', kind: 'row', label: t('mail.provider.gmail'), detail: t('connect.gmailHint'),
      run: () => choose('gmail') },
    { id: 'icloud', kind: 'row', label: t('mail.provider.icloud'), detail: t('setup.icloudNotice'),
      run: () => choose('icloud') },
    { id: 'other', kind: 'row', label: t('connect.other'), detail: t('connect.otherHint'), run: () => choose('other') },
    { id: 'cancel', kind: 'button', label: t('setup.cancel'), run: close },
  ]
  return <AdminContent {...frame} sheet={{ title: t('mail.connectOwn'), items, close }} />
}
