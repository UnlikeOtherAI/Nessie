import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import {
  buildDevMenuModel, DEV_FOLDS, DEV_FOLDS_CLOSED_AT_FIRST,
} from '../../components/features/dev/buildDevMenuModel'
import { devComputers, groupDevTasks } from '../../lib/dev-work'
import { SidebarMenu, type SidebarMenuExpansionController } from '../../components/shared/sidebar-menu'
import { useDevTasks } from '../../facades/executors/dev-tasks'
import { useExecutors } from '../../facades/executors/hooks'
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
  const { hasMore, query, tasks } = useDevTasks()
  const executors = useExecutors()

  const cookieName = useCallback((id: string) => `devMenuCollapsed-${id}`, [])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    DEV_FOLDS, cookieName, (id) => DEV_FOLDS_CLOSED_AT_FIRST.includes(id),
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => (DEV_FOLDS as readonly string[]).includes(id)
      ? !collapsedSections[id as (typeof DEV_FOLDS)[number]] : fallback,
    toggle: (id) => {
      if ((DEV_FOLDS as readonly string[]).includes(id)) toggleSection(id as (typeof DEV_FOLDS)[number])
    },
  }), [collapsedSections, toggleSection])

  const currentTaskId = /^\/dev\/[^/]+\/([^/?#]+)/.exec(pathname)?.[1]

  return (
    <SidebarMenu
      expansion={controller}
      model={buildDevMenuModel({
        computers: devComputers(executors.data ?? [], tasks),
        // A computer's own page is its home; Dev is a doorway to it, never a
        // second copy of it.
        computerPath: (computerId) => `/admin/computers/${computerId}`,
        computersState: executors.isPending
          ? { label: t('list.loading'), status: 'loading' } : { status: 'ready' },
        currentTaskId: currentTaskId ? decodeURIComponent(currentTaskId) : null,
        hasMore,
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
