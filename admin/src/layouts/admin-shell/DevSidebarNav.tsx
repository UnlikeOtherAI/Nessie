import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  buildDevMenuModel, DEV_FOLDS, DEV_FOLDS_CLOSED_AT_FIRST,
} from '../../components/features/dev/buildDevMenuModel'
import { devComputers, groupDevTasks } from '../../lib/dev-work'
import { SidebarMenu, type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu'
import { useDevTasks } from '../../facades/executors/dev-tasks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useComputerNavigation } from '../../facades/executors/navigation'
import { formatRelativeTime } from '../../i18n/formatters'
import { useCookieBackedSidebarSections } from './useCookieBackedSidebarSections'

/**
 * The Dev menu: the coding work running on the computers this reader can
 * reach, handed to the one sidebar menu as a model. What it holds is
 * `buildDevMenuModel`'s and how a row is drawn is the menu's, as everywhere
 * else.
 */
export const DevSidebarNav = ({ pathname }: { pathname: string }) => {
  const { i18n, t } = useTranslation('dev')
  const { t: common } = useTranslation('common')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const layout = useNavigationLayout()
  const { hasMore, loadMore, loadingMore, query, tasks } = useDevTasks()
  const executors = useComputerNavigation()

  // A cookie name cannot carry the group id's colon.
  const cookieName = useCallback((id: string) => `devMenuCollapsed-${id.replace(/^group:/, '')}`, [])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    DEV_FOLDS, cookieName, (id) => DEV_FOLDS_CLOSED_AT_FIRST.includes(id),
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => DEV_FOLDS.includes(id) ? !collapsedSections[id] : fallback,
    toggle: (id) => { if (DEV_FOLDS.includes(id)) toggleSection(id) },
  }), [collapsedSections, toggleSection])

  const currentTaskId = pathname.startsWith('/dev/computers/') ? null : /^\/dev\/[^/]+\/([^/?#]+)/.exec(pathname)?.[1]

  return (
    <SidebarMenu
      expansion={controller}
      model={buildDevMenuModel({
        computers: devComputers(executors.data ?? [], tasks),
        // Monitoring stays in Computers; Admin owns machine configuration.
        computerPath: (computerId) => `/dev/computers/${computerId}`,
        computersState: executors.isPending
          ? { label: t('list.loading'), status: 'loading' } : { status: 'ready' },
        more: hasMore ? { busy: loadingMore, label: t('list.more'), onPress: loadMore } : undefined,
        currentTaskId: currentTaskId ? decodeURIComponent(currentTaskId) : null,
        currentComputerId: /^\/dev\/computers\/([^/]+)/.exec(pathname)?.[1] ?? null,
        ciCurrent: pathname === '/dev/failing-ci',
        dashboardCurrent: pathname === '/dev' || pathname === '/dev/dashboard',
        dashboardPath: layout === 'split' ? '/dev' : '/dev/dashboard',
        since: (updatedAt) => formatRelativeTime(updatedAt, locale),
        state: query.isError
          ? {
            message: t('list.error'),
            onRetry: () => { void query.refetch() },
            retryLabel: common('retry'),
            status: 'error',
          }
          : query.isPending ? { label: t('list.loading'), status: 'loading' } : { status: 'ready' },
        t,
        tasks: groupDevTasks(tasks),
      })}
    />
  )
}
