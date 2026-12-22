import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { PROVIDER_LABEL, useBoardSourceProviders, useStartConnection } from '../../../facades/board-sources/hooks'
import { useAuthorizeCommsConnection } from '../../../facades/connections/authorization'
import { useCommsProviders } from '../../../facades/connections/hooks'
import { useCheckMemoryConnection, useMemoryConnection } from '../../../facades/memory/hooks'
import type { AdminItem, AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { HAS_ACCOUNTS, useIntegration } from '../../../components/features/apps/useIntegration'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAccountRows } from './AccountRows'
import { AdminContent, useAdminList } from './AdminContent'
import { BrowserHome } from './BrowserHome'
import { ConsentPicker } from './ConsentPicker'
import { LocalModels } from './LocalModels'
import { Research } from './Research'

type Frame = AdminScreen & AdminPublisher

export default function Integration({ publish }: AdminPublisher) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const { me } = useAuthSession()
  const location = useLocation()
  const navigate = useOpenRoute()
  const accountRows = useAccountRows()
  const [another, add] = useState(false)
  const model = useIntegration(location.pathname.split('/').at(-1))
  if (!model) return <AdminContent publish={publish} title={t('integrations.integration')} items={[
    { id: 'missing', kind: 'empty', label: t('integrations.notFound'), detail: t('integrations.renamed') },
    { id: 'browse', kind: 'button', label: t('integrations.browseApps'), run: () => void navigate('/admin/apps') },
  ]} />
  const { accounts, integration, integrationName, mine, company, about, communityNote, isManager } = model
  const { slug, ways } = integration
  const items: AdminItem[] = [{ id: 'about', kind: 'row', label: t(`integrations.purpose.${integration.purpose}`),
    detail: t(`integrations.${about}`, { service: integrationName }) }]
  const frame = { title: integrationName, publish, items }
  const connected = accounts.some(row => row.kind === 'comms' && row.service === 'microsoft')
  if (slug === 'google-workspace') {
    items.push({ id: 'google', kind: 'button', primary: true, label: t('googlePage.manage'),
      run: () => void navigate('/admin/personal/google', { state: location.state }) })
  } else if (slug === 'microsoft-365') {
    items.push({ id: 'microsoft', kind: 'row', label: t('integrations.signInMicrosoft'),
      detail: t(connected && !another ? 'microsoftPage.manageBelow' : 'microsoftPage.description') })
    if (connected && !another) items.push({ id: 'another', kind: 'button',
      label: t('microsoftPage.connectAnother'), run: () => add(true) })
  }
  if (HAS_ACCOUNTS(integration)) {
    const pending = state(mine, t('page.accountListError'), 'mine-') ??
      (slug === 'cloud-browser' && isManager ? state(company, t('page.accountListError'), 'company-') : null)
    if (pending) items.push(...pending)
    else if (accounts.length) items.push({ id: 'accounts', kind: 'row', label: t('integrations.accounts') },
      ...accountRows(accounts))
    else items.push({ id: 'none', kind: 'empty', label: t('integrations.noAccounts', { service: integrationName }) })
  }
  items.push({ id: 'ways', kind: 'row', label: t('integrations.waysTitle') })
  for (const scope of ['you', 'project', 'company'] as const) {
    const { href, sentence } = ways[scope]
    items.push({ id: 'way-' + scope, kind: 'row', label: t(`integrations.for.${scope}`),
      detail: t(`integrations.${sentence}`, { service: integrationName }),
      run: href ? () => void navigate(href) : undefined })
  }
  if (communityNote) items.push({ id: 'community', kind: 'notice', label: communityNote })
  switch (slug) {
    case 'microsoft-365':
      if (another || !connected && mine.isSuccess) return <ConsentPicker {...frame} provider="microsoft" />
      break
    case 'slack': return <Slack {...frame} />
    case 'jira':
    case 'linear':
    case 'github':
    case 'trello': return <Tickets {...frame} provider={slug} />
    case 'local-ai': return <LocalModels {...frame} />
    case 'deep-water':
      items.push({ id: 'enable', kind: 'row', label: t('integrations.enableForTeam') })
      return <Research {...frame} />
    case 'memory': return <Memory {...frame} />
    case 'cloud-browser':
      if (mine.isSuccess && !accounts.some(row => row.scope === 'person')) {
        return <BrowserHome {...frame} levels={[{ scope: 'user', teamId: me?.context.teamId ?? null }]} />
      }
      break
  }
  return <AdminContent {...frame} />
}

function Slack(screen: Frame) {
  const providers = useCommsProviders()
  const start = useAuthorizeCommsConnection()
  const [failed, fail] = useState(false)
  const available = providers.data?.providers.some(row => row.provider === 'slack' && row.available)
  return <SignIn {...screen} service="Slack" query={providers} available={!!available} failed={failed}
    busy={start.isPending} connect={() => {
      fail(false)
      void start.authorize({ provider: 'slack' }).catch(() => fail(true))
    }} />
}

function Tickets({ provider, ...screen }: Frame & { provider: 'jira' | 'linear' | 'github' | 'trello' }) {
  const providers = useBoardSourceProviders()
  const start = useStartConnection()
  const entry = providers.data?.find(row => row.provider === provider)
  return <SignIn {...screen} service={PROVIDER_LABEL[provider]} query={providers}
    available={!!entry} keyOnly={entry && !entry.methods.includes('oauth')} busy={start.isPending}
    failed={start.isError} connect={() => start.mutate({ provider })} />
}

function SignIn({ service, available, keyOnly, failed, busy, query, connect, ...screen }: Frame & {
  service: string; available: boolean; keyOnly?: boolean; failed: boolean; busy: boolean; connect: () => void
  query: { isPending: boolean; isError: boolean; refetch: () => unknown }
}) {
  const { t } = useTranslation('settingsConnections')
  const { state } = useAdminList()
  const items = [...screen.items]
  const pending = state(query, t('page.accountListError'), 'providers-')
  const controls: AdminItem[] = []
  if (pending) controls.push(...pending)
  else if (!available || keyOnly) {
    controls.push({ id: 'unavailable', kind: 'notice',
      label: t(keyOnly ? 'integrations.keyConnection' : 'integrations.notConfigured', { service }) })
  } else {
    controls.push({ id: 'connect', kind: 'button', primary: true, disabled: busy, run: connect,
      label: t(service === 'Slack' ? 'integrations.connectSlack' : 'integrations.connectService', { service }) })
    if (failed) controls.push({ id: 'refusal', kind: 'notice', tone: 'danger',
      label: t('integrations.connectFailed', { service }) })
  }
  items.splice(1, 0, ...controls)
  return <AdminContent {...screen} items={items} />
}

function Memory(screen: Frame) {
  const { t, i18n } = useTranslation('settingsConnections')
  const connection = useMemoryConnection()
  const check = useCheckMemoryConnection()
  const { state } = useAdminList()
  const controls: AdminItem[] = []
  const status = connection.data
  const pending = state(connection, t('integrations.memory.checkFailed'), 'memory-')
  if (pending) controls.push(...pending)
  else if (status) {
    controls.push({ id: 'memory', kind: 'row', label: t('integrations.memory.title'),
      detail: status.configured ? t('integrations.memory.service', { service: status.service ?? '' })
        : t('integrations.memory.notConfigured') })
    if (status.configured && !status.identityReady) controls.push({ id: 'identity', kind: 'notice', tone: 'warning',
      label: t('integrations.memory.identityRequired') })
    controls.push({ id: 'check', kind: 'button', primary: true, disabled: !status.configured || check.isPending,
      label: t(check.isPending ? 'integrations.memory.checking' : 'integrations.memory.check'),
      run: () => check.mutate() })
    if (check.isError) controls.push({ id: 'failed', kind: 'notice', tone: 'danger',
      label: t('integrations.memory.checkFailed') })
    if (check.data) {
      for (const id of ['read', 'write'] as const) {
        const leg = check.data[id]
        controls.push({ id, kind: 'row', label: t(`integrations.memory.${id}`),
          detail: leg.ok ? t('integrations.memory.works') : t(`integrations.memory.failures.${leg.failure ?? 'unavailable'}`) })
      }
      controls.push({ id: 'checked', kind: 'notice', label: t('integrations.memory.checkedAt', {
        time: new Date(check.data.checkedAt).toLocaleTimeString(i18n.language),
      }) })
    }
  }
  const items = [...screen.items]
  items.splice(1, 0, ...controls)
  return <AdminContent {...screen} items={items} />
}
