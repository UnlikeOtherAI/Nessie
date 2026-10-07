import type { TFunction } from 'i18next'

import type { SidebarMenuModel, SidebarMenuRow } from '../../../components/shared/sidebar-menu'
import {
  ADMIN_NAV,
  adminNavGroupTranslationKey,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
  isAdminNavItemVisible,
  type AdminNavViewer,
} from '../admin-nav-items'

export const AUTOMATIONS_PATH = '/admin/automations'

export type AdminMenuInput = {
  failedWorkflowRuns: number
  onFullRefresh?: () => void
  pathname: string
  t: TFunction<'shell'>
  viewer: AdminNavViewer
}

/** Each visible content home is one direct row; its destinations live in page tabs. */
export const buildAdminMenuModel = ({
  failedWorkflowRuns,
  onFullRefresh,
  pathname,
  t,
  viewer,
}: AdminMenuInput): SidebarMenuModel => {
  const rows: SidebarMenuRow[] = ADMIN_NAV
    .filter((group) => isAdminNavGroupVisible(group, viewer))
    .flatMap((group) => {
      const destinations = group.items.filter((item) => isAdminNavItemVisible(item, viewer))
      const home = destinations[0]
      if (!home) return []
      const active = group.items.some((item) => isAdminNavItemActive(item, pathname))
      return [{
        badge: group.id === 'agents'
          ? {
            count: failedWorkflowRuns,
            label: t('adminNav.failedWorkflowRuns', { total: failedWorkflowRuns }),
            testId: 'nav-workflows-failed-count',
          }
          : undefined,
        id: `admin-home-${group.id}`,
        kind: 'row' as const,
        label: t(adminNavGroupTranslationKey(group.id)),
        leading: group.leading,
        selection: active ? 'current' as const : undefined,
        to: home.path,
      }]
    })

  const groups: SidebarMenuModel['groups'] = [{
    header: { collapsible: false, label: t('navigation.admin') },
    id: 'admin-homes',
    items: { items: rows, status: 'ready' },
  }]
  if (onFullRefresh) groups.push({
    id: 'native',
    separated: true,
    items: { items: [{
      id: 'full-refresh',
      kind: 'row',
      label: t('adminNav.fullRefresh'),
      leading: { icon: 'refresh' },
      onSelect: () => onFullRefresh(),
    }], status: 'ready' },
  })

  return {
    frame: 'aside',
    groups,
    id: 'admin',
    label: t('navigation.admin'),
  }
}
