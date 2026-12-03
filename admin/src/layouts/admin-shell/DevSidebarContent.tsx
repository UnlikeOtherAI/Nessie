import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { buildDevMenuModel, DEV_FOLDS, DEV_SETTLED_FOLD } from '../../components/features/dev/buildDevMenuModel'
import { devComputers } from '../../lib/dev-work'
import { type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu'
import { ExecutorSessionCatalog, useSessionSourceFilter } from '../../components/features/executors/ExecutorSessionCatalog'
import { useDevTasks } from '../../facades/executors/dev-tasks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useComputerNavigation } from '../../facades/executors/navigation'
import { useCookieBackedSidebarSections } from './useCookieBackedSidebarSections'

/** Computer navigation and the same source catalog as the owning pages. */
export const DevSidebarContent = ({ pathname }: { pathname: string }) => {
  const { t } = useTranslation('dev')
  const layout = useNavigationLayout()
  const [source] = useSessionSourceFilter()
  const { tasks, query, hasMore } = useDevTasks(source)
  const executors = useComputerNavigation()
  const computers = devComputers(executors.data ?? [], tasks)
  const cookieName = useCallback((id: string) => `devMenuCollapsed-${id.replace(/^group:/, '')}`, [])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    DEV_FOLDS, cookieName, id => id === DEV_SETTLED_FOLD,
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => DEV_FOLDS.includes(id) ? !collapsedSections[id] : fallback,
    toggle: id => { if (DEV_FOLDS.includes(id)) toggleSection(id) },
  }), [collapsedSections, toggleSection])
  const model = buildDevMenuModel({
    computers,
    computerPath: computerId => `/dev/computers/${computerId}`,
    computersState: executors.isPending ? { label: t('list.loading'), status: 'loading' } : { status: 'ready' },
    ciCurrent: pathname === '/dev/failing-ci',
    dashboardCurrent: pathname === '/dev' || pathname === '/dev/dashboard',
    dashboardPath: layout === 'split' ? '/dev' : '/dev/dashboard',
    currentComputerId: /^\/dev\/computers\/([^/]+)/.exec(pathname)?.[1] ?? null,
    sessionCountsComplete: source === 'all' && query.isSuccess && !hasMore,
    t,
  })
  return <ExecutorSessionCatalog home="dev" sidebar={{ expansion: controller, model, hasComputers: computers.length > 0 }} />
}
