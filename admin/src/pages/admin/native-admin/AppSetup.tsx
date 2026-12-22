import { SHOPIFY_ADMIN_CATALOG_ID, type AppDetailRecord } from '@nessie/schemas'
import { useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { appUnavailableExplanation } from '../../../components/features/apps/app-card-presentation'
import { appDetailCta } from '../../../components/features/apps/app-detail-view'
import { deepCrmGroupSummary } from '../../../components/features/deep-crm/DeepCrmCapabilityGroups'
import { readinessCopy, syncFailureCopy } from '../../../components/features/deep-crm/deep-crm-readiness-copy'
import { projectBoardName } from '../../../facades/boards/board-name-presentation'
import { useProjectBoards } from '../../../facades/boards/hooks'
import { DEEP_WATER_PRODUCT_SLUG } from '../../../facades/deep-water/hooks'
import {
  useDeepCrmReadiness, useDeepCrmToolGroups, useSessionTeamName, useSyncDeepCrm,
} from '../../../facades/integrations/deep-crm-hooks'
import { useCanModifyProject } from '../../../facades/projects/administration'
import { useProjects } from '../../../facades/projects/hooks'
import { appText } from '../../../i18n/apps'
import { formatRelativeTime } from '../../../i18n/formatters'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useAccountSection, type AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'
import { appGuide } from './AppConnect'
import { Research } from './Research'

type Setup = NonNullable<AppDetailRecord['setupSurface']>
export function AppSetup({ frame, app, connect, administers }: {
  frame: AccountFrame; app: AppDetailRecord; connect: (scope: 'user' | 'project') => void; administers: boolean
}) {
  const { t: common } = useTranslation('common')
  const open = useOpenRoute()
  const [boards, show] = useState(false)
  const items = [...frame.items]
  const content = { ...frame, items }
  const section = useAccountSection(content)
  if (!app.availableForNewConnections) {
    items.push({ id: 'unavailable', kind: 'notice', label: appText('catalog.unavailableForNewConnections') })
    return <AdminContent {...content} />
  }
  if (app.slug === DEEP_WATER_PRODUCT_SLUG) {
    items.push({ id: 'product', kind: 'notice', label: appText('connect.deepWaterProduct') })
    return <Research {...content} />
  }
  const disabled = appDetailCta(app).kind !== 'connect'
  const blocked = appUnavailableExplanation(app)
  items.push(...appGuide(app.slug, common('helpRail.guide')))
  if (disabled && blocked) items.push({ id: 'unavailable', kind: 'notice', label: blocked.text })
  items.push({ id: 'personal', kind: 'row', label: appText('connect.forYou'), detail: appText('connect.forYouDescription') },
    { id: 'user', kind: 'button', label: appText('connect.connectForYou'), disabled, primary: true, run: () => connect('user') })
  if (app.id !== SHOPIFY_ADMIN_CATALOG_ID) items.push({ id: 'place', kind: 'row',
    label: appText('connect.projectOrChannel'), detail: appText('connect.projectChannelDescription') },
  { id: 'project', kind: 'button', label: appText('connect.connectProjectOrChannel'), disabled, run: () => connect('project') })
  if (app.setupSurface) items.push({ id: 'board', kind: 'row', label: appText('connect.projectBoard'),
    detail: appText('connect.projectBoardDescription'), meta: app.setupSurface.label, run: () => show(true) })
  if (app.id !== SHOPIFY_ADMIN_CATALOG_ID) {
    items.push({ id: 'company', kind: 'row', label: appText('connect.company'), detail: appText('connect.companyDescription')
      + ' ' + appText(administers ? 'connect.companyConnectionsPrefix' : 'connect.askCompanyAdmin'),
      meta: administers ? appText('connect.companyConnections') : undefined,
      run: administers ? () => void open('/admin/connections') : undefined })
  }
  if (boards && app.setupSurface) return <Projects frame={section(app.setupSurface.label, () => show(false))}
    setup={app.setupSurface} />
  return <AdminContent {...content} />
}

function Projects({ frame, setup }: { frame: AccountFrame; setup: Setup }) {
  const projects = useProjects()
  const [id, select] = useState<string>()
  const { state } = useAdminList()
  const pending = state(projects)
  const items = pending ?? []
  const project = projects.data?.find(row => row.id === id)
  if (!pending && project) return <Boards frame={frame} project={project} setup={setup}
    back={() => select(undefined)} />
  if (!pending && !projects.data?.length) items.push({ id: 'empty', kind: 'empty', label: appText('detail.noProjectsYet') })
  if (!pending) for (const row of projects.data ?? []) items.push({ id: row.id, kind: 'row', label: row.name,
    run: () => select(row.id) })
  return <AdminContent {...frame} items={items} />
}

function Boards({ frame, project, setup, back }: {
  frame: AccountFrame; project: { id: string; name: string }; setup: Setup; back: () => void
}) {
  const { t } = useTranslation('projects')
  const { t: common } = useTranslation('common')
  const { state } = useAdminList()
  const open = useOpenRoute()
  const allowed = useCanModifyProject(project.id)
  const boards = useProjectBoards(allowed ? project.id : undefined)
  const items = [...frame.items]
  items.push({ id: 'back', kind: 'button', label: common('back'), run: back },
    { id: 'project', kind: 'row', label: project.name })
  if (allowed) {
    const pending = state(boards)
    if (pending) items.push(...pending)
    else for (const row of boards.data ?? []) items.push({ id: row.id, kind: 'row', label: projectBoardName(row, t),
      run: () => void open('/projects/' + project.id + '/boards/' + row.id + '/settings?tab=sources&connect=' + setup.provider) })
  }
  return <AdminContent {...frame} items={items} />
}

export function Crm({ frame, render, selectAgents }: {
  frame: AccountFrame; render: (frame: AccountFrame) => ReactElement; selectAgents: () => void
}) {
  const { t, i18n } = useTranslation('deepCrm')
  const { pathname } = useLocation()
  const open = useOpenRoute()
  const read = useDeepCrmReadiness()
  const teamName = useSessionTeamName()
  const sync = useSyncDeepCrm()
  const [failure, setFailure] = useState<string | null>(null)
  const items = [...frame.items]
  const agentsTabHref = pathname + '?tab=agents'
  const copy = read.readiness && readinessCopy(read.readiness, {
    agentsTabHref, teamName, formatTime: iso => formatRelativeTime(iso, i18n.language),
  })
  if (copy) {
    items.push({ id: 'readiness', kind: 'row', label: copy.headline, detail: copy.detail ?? undefined })
    for (const control of copy.controls) {
      const adoptIdentity = control === 'sync_as_me'
      items.push({ id: control, kind: 'button', disabled: sync.isPending, primary: adoptIdentity,
        label: sync.isPending && sync.variables?.adoptIdentity === adoptIdentity
          ? t('team.reading') : t(adoptIdentity ? 'team.syncAsMe' : 'team.refresh'),
        run: () => {
          setFailure(null)
          sync.mutate({ adoptIdentity }, { onError: error => setFailure(syncFailureCopy(error)) })
        } })
    }
    if (copy.note) items.push({ id: 'crm-note', kind: 'notice', label: copy.note })
    const link = copy.link
    if (link) items.push({ id: 'crm-link', kind: 'row', label: link.label,
      run: link.href === agentsTabHref ? selectAgents : () => void open(link.href) })
    if (failure) items.push({ id: 'sync-error', kind: 'notice', tone: 'danger', label: failure })
  } else if (read.isError) items.push({ id: 'crm-error', kind: 'notice', label: t('team.unread') },
    { id: 'crm-retry', kind: 'button', label: t('team.retry'), run: read.retry })
  return render({ ...frame, items })
}

export function CrmGroups({ frame }: { frame: AccountFrame }) {
  const groups = useDeepCrmToolGroups()
  const { t } = useTranslation('deepCrm')
  const { state } = useAdminList()
  const items = [...frame.items]
  const pending = state(groups, t('about.unread'), 'groups-')
  const team = groups.data?.team
  if (pending) items.push(...pending)
  else if (!team?.groups.length) items.push({ id: 'empty', kind: 'empty', label: t('about.none') })
  else {
    items.push({ id: 'groups', kind: 'row', label: t('readiness.toolCount', { count: team.counts.tools, groups: team.groups.length }),
      detail: team.counts.explicit ? t('about.explicitNote') : undefined })
    for (const group of team.groups) items.push({ id: 'group-' + group.id, kind: 'row', label: group.label,
      detail: deepCrmGroupSummary(group, t) })
  }
  return <AdminContent {...frame} items={items} />
}
