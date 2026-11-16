import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { buildDevMenuModel, DEV_FOLDS, DEV_FOLDS_CLOSED_AT_FIRST } from '../../components/features/dev/buildDevMenuModel'
import { devComputers, groupDevTasks } from '../../lib/dev-work'
import { type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu'
import { ExecutorSessionCatalog, useSessionSourceFilter } from '../../components/features/executors/ExecutorSessionCatalog'
import { useDevTasks } from '../../facades/executors/dev-tasks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useComputerNavigation } from '../../facades/executors/navigation'
import { formatRelativeTime } from '../../i18n/formatters'
import { useCookieBackedSidebarSections } from './useCookieBackedSidebarSections'

/** Computer navigation and the same source catalog as the owning pages. */
export const DevSidebarContent = ({ pathname }: { pathname: string }) => {
  const { i18n, t } = useTranslation('dev')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const layout = useNavigationLayout()
  const [source] = useSessionSourceFilter()
  const { tasks } = useDevTasks(source)
  const executors = useComputerNavigation()
  const cookieName = useCallback((id: string) => `devMenuCollapsed-${id.replace(/^group:/, '')}`, [])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    DEV_FOLDS, cookieName, id => DEV_FOLDS_CLOSED_AT_FIRST.includes(id),
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => DEV_FOLDS.includes(id) ? !collapsedSections[id] : fallback,
    toggle: id => { if (DEV_FOLDS.includes(id)) toggleSection(id) },
  }), [collapsedSections, toggleSection])
  const model = buildDevMenuModel({
    computers: devComputers(executors.data ?? [], tasks),
    computerPath: computerId => `/dev/computers/${computerId}`,
    computersState: executors.isPending ? { label: t('list.loading'), status: 'loading' } : { status: 'ready' },
    currentTaskId: null,
    ciCurrent: pathname === '/dev/failing-ci',
    dashboardCurrent: pathname === '/dev' || pathname === '/dev/dashboard',
    dashboardPath: layout === 'split' ? '/dev' : '/dev/dashboard',
    currentComputerId: /^\/dev\/computers\/([^/]+)/.exec(pathname)?.[1] ?? null,
    since: updatedAt => formatRelativeTime(updatedAt, locale),
    state: { status: 'ready' }, t, tasks: groupDevTasks(tasks),
  })
  return <ExecutorSessionCatalog home="dev" sidebar={{ expansion: controller,
    model: { ...model, groups: model.groups.slice(0, 1) } }} />
}
