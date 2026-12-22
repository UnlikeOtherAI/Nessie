import type { AppDetailRecord } from '@nessie/schemas'
import { useLocation } from 'react-router-dom'
import { appCardStatus, appUnavailableExplanation } from '../../../components/features/apps/app-card-presentation'
import {
  appDetailCta, appDetailLinks, appDetailStats, appDetailTabs, appHeroMeta, appIsManagedDeepCrm,
  appNotFoundMessage, appProviderLine, capabilitiesNote,
} from '../../../components/features/apps/app-detail-view'
import { appTrustBadge, appTrustOrigin, appTrustState } from '../../../components/features/apps/app-trust'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import { appText } from '../../../i18n/apps'
import type { AdminPublisher } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAppDetail } from '../../AppDetailPage'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { AppAccess } from './AppAccess'
import { AppAccounts } from './AppAccounts'
import { AppBooks } from './AppBooks'
import { AppConnect } from './AppConnect'
import { AppEdit } from './AppEdit'
import { AppManage } from './AppManage'
import { AppSetup, Crm, CrmGroups } from './AppSetup'
import { Research } from './Research'

type Props = { app: AppDetailRecord; frame: AccountFrame; model: ReturnType<typeof useAppDetail> }

export default function AppDetail({ publish }: AdminPublisher) {
  const slug = useLocation().pathname.split('/').at(-1)
  const { state } = useAdminList()
  const model = useAppDetail(slug)
  const { app, query } = model
  const title = app?.displayName ?? appText('detail.app')
  const pending = state(query, appNotFoundMessage(false))
  if (pending || !app) return <AdminContent publish={publish} title={title} items={pending
    ?? [{ id: 'empty', kind: 'empty', label: appNotFoundMessage(false) }]} />
  return <Detail key={app.id} app={app} frame={{ title, publish, items: [] }} model={model} />
}

function Detail({ frame, app, model }: Props) {
  const open = useOpenRoute()
  const { activeTab, selectTab, viewer, setConnectScope, connectScope, reconnecting, setReconnecting } = model
  const { items } = frame
  const trust = appTrustState(app)
  const badge = appTrustBadge(trust, appTrustOrigin(app))
  const status = appCardStatus(app)
  const cta = appDetailCta(app)
  const research = app.slug === DEEP_WATER_PRODUCT_SLUG
  const crm = appIsManagedDeepCrm(app)
  const description = app.slug === 'odoo' || app.slug === 'google-analytics'
    ? appText('integrations.items.' + app.slug + '.description') : app.longDescription ?? app.shortDescription
  items.push({ id: 'app', kind: 'row', avatar: true, portrait: app.iconUrl?.startsWith('/api/') ? app.iconUrl : undefined,
    label: appProviderLine(app), detail: description, meta: [status.kind !== 'none' && status.label, appHeroMeta(app)]
      .filter(Boolean).join(' · ') },
  { id: 'trust', kind: 'row', label: badge.label, detail: badge.description })
  const approval = app.nessieApproval
  if (trust === 'reviewed' && approval) items.push({ id: 'evidence', kind: 'row', label: appText('catalog.reviewEvidence'),
    detail: [appText('catalog.reviewDates', { tested: new Date(approval.testedAt).toLocaleDateString(),
      expires: new Date(approval.expiresAt).toLocaleDateString() }), ...approval.limitations].join('\n'),
    run: () => void openExternalUrl(approval.evidenceUrl) })
  if (!research && !crm) {
    if (cta.kind === 'connect') items.push({ id: 'action', kind: 'button', label: cta.label, primary: true,
      run: () => setConnectScope('user') })
    if (cta.kind === 'link' || cta.kind === 'open') items.push({ id: 'action', kind: 'button', label: cta.label,
      primary: true, run: () => void open(cta.href) })
    if (cta.kind === 'disabled' || cta.kind === 'none' && status.kind === 'quiet') {
      const blocked = !app.availableForNewConnections && app.appSource === 'nessie_catalog'
        ? { text: appText('catalog.unavailableForNewConnections'), link: null } : appUnavailableExplanation(app)
      const link = blocked?.link
      items.push({ id: 'blocked', kind: 'notice', label: blocked?.text ?? (cta.kind === 'disabled'
        ? cta.title : appText('catalog.unavailableForNewConnections')) })
      if (link) items.push({ id: 'repair-link', kind: 'row', label: link.label, run: () => void open(link.href) })
    }
  }
  if (app.canCurate) items.push({ id: 'edit', kind: 'button', label: appText('curation.edit'),
    run: () => model.setEditOpen(true) })
  const tabs = appDetailTabs(app, viewer)
  items.push({ id: 'tabs', kind: 'tabs', label: appText('detail.tabsAria'), selected: activeTab,
    choices: tabs.map(({ id, label, count }) => ({ id, label: label + (count === null ? '' : ' (' + count + ')'),
      run: () => selectTab(id) })) })
  if (app.canCurate && model.editOpen) return <AppEdit frame={frame} app={app} close={() => model.setEditOpen(false)} />
  if (!app.integrationPath && !research && !crm
    && (reconnecting || connectScope && app.availableForNewConnections)) {
    return <AppConnect frame={frame} app={app} reconnectConnection={reconnecting} initialScope={connectScope ?? 'user'}
      onClose={() => { setConnectScope(null); setReconnecting(null) }} />
  }
  if (crm) return <Crm frame={frame} selectAgents={() => selectTab('agents')} render={content =>
    <Tab frame={content} app={app} model={model} />} />
  return <Tab frame={frame} app={app} model={model} />
}

function Tab({ frame, app, model }: Props) {
  const open = useOpenRoute()
  const { activeTab, selectTab, viewer } = model
  switch (activeTab) {
    case 'accounts': return <AppAccounts frame={frame} app={app} model={model} />
    case 'agents': return <AppAccess frame={frame} app={app} />
    case 'manage': return <AppManage frame={frame} app={app} administers={viewer.administers} />
    case 'connect': return <AppSetup frame={frame} app={app} connect={model.setConnectScope} administers={viewer.administers} />
  }
  const items = [...frame.items]
  const stats = appDetailStats(app)
  if (stats.length) items.push({ id: 'stats', kind: 'row', label: appText('detail.details'),
    detail: stats.map(row => row.label + ' · ' + row.value).join('\n') })
  if (app.agentsWithAccess.length) {
    items.push({ id: 'using', kind: 'row', label: appText('detail.usedByAgents') })
    for (const agent of app.agentsWithAccess) items.push({ id: 'agent-' + agent.agentId, kind: 'row', avatar: true,
      label: agent.name, run: () => void open('/admin/agents/' + agent.agentId) })
  }
  if (app.vendor) items.push({ id: 'vendor', kind: 'row', label: appText('detail.provider'), detail: app.vendor })
  for (const [index, link] of appDetailLinks(app).entries()) items.push({ id: 'link-' + index, kind: 'row',
    label: link.label, detail: link.href, run: () => void openExternalUrl(link.href) })
  const content = { ...frame, items }
  if (appIsManagedDeepCrm(app)) return <CrmGroups frame={content} />
  const note = capabilitiesNote(app)
  if (note) items.push({ id: 'capabilities', kind: 'notice', label: note })
  if (!app.capabilities.tools.length) items.push({ id: 'empty', kind: 'empty', label: appText(app.availableForNewConnections
    ? 'detail.emptyCapabilityList' : 'catalog.capabilitiesUnavailable') })
  for (const tool of app.capabilities.tools) items.push({ id: 'tool-' + tool.name, kind: 'row', label: tool.name,
    detail: tool.description ?? undefined })
  if (app.slug === DEEP_WATER_PRODUCT_SLUG) return <Research {...content} />
  if (app.slug === 'xero') return <AppBooks app={app} frame={content} selectTab={selectTab} />
  return <AdminContent {...content} />
}
