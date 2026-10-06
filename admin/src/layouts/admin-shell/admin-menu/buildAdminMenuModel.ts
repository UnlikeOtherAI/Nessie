import type { TFunction } from 'i18next'

import type {
  SidebarMenuGroup,
  SidebarMenuModel,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import {
  ADMIN_NAV,
  adminNavGroupTranslationKey,
  adminNavItemTranslationKey,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
  isAdminNavItemVisible,
  type AdminNavGroup,
  type AdminNavViewer,
} from '../admin-nav-items'

export const AUTOMATIONS_PATH = '/admin/automations'

export type AdminMenuInput = {
  /**
   * Runs of the reader's workflows that failed: the menu itself answers "did
   * anything break?", beside Automations, where the Workflows tab holds them.
   */
  failedWorkflowRuns: number
  /** Present inside the native shell, which can reload itself past its cache. */
  onFullRefresh?: () => void
  pathname: string
  t: TFunction<'shell'>
  viewer: AdminNavViewer
}

/**
 * A group folded by default still opens for a reader who arrives on one of
 * its pages, so the list never hides where they are standing.
 */
export const adminGroupStartsCollapsed = (group: AdminNavGroup, pathname: string): boolean =>
  Boolean(group.collapsedByDefault)
  && !group.items.some((item) => isAdminNavItemActive(item, pathname))

/**
 * What the Admin menu holds for the person reading it: the groups they may
 * see, each with the pages they may open, decided from entitlement alone.
 */
export const buildAdminMenuModel = ({
  failedWorkflowRuns,
  onFullRefresh,
  pathname,
  t,
  viewer,
}: AdminMenuInput): SidebarMenuModel => {
  const groups: SidebarMenuGroup[] = ADMIN_NAV
    .filter((group) => isAdminNavGroupVisible(group, viewer))
    .map((group) => ({
      domId: `admin-nav-${group.id}`,
      header: {
        label: t(adminNavGroupTranslationKey(group.id)),
        startsCollapsed: adminGroupStartsCollapsed(group, pathname),
      },
      id: group.id,
      items: {
        items: group.items
          .filter((item) => isAdminNavItemVisible(item, viewer))
          .map((item): SidebarMenuRow => ({
            badge: item.path === AUTOMATIONS_PATH
              ? {
                count: failedWorkflowRuns,
                label: t('adminNav.failedWorkflowRuns', { total: failedWorkflowRuns }),
                testId: 'nav-workflows-failed-count',
              }
              : undefined,
            id: item.path,
            kind: 'row',
            label: t(adminNavItemTranslationKey(item.path) ?? item.label),
            hint: item.scopeHint ? t(`adminNav.adminNavigation.scopes.${item.scopeHint}`) : undefined,
            leading: item.leading,
            selection: isAdminNavItemActive(item, pathname) ? 'current' : undefined,
            to: item.path,
          })),
        status: 'ready',
      },
    }))

  return {
    frame: 'aside',
    groups: onFullRefresh
      ? [...groups, {
        id: 'native',
        items: {
          items: [{
            id: 'full-refresh',
            kind: 'row',
            label: t('adminNav.fullRefresh'),
            leading: { icon: 'refresh' },
            onSelect: () => onFullRefresh(),
          }],
          status: 'ready',
        },
        separated: true,
      }]
      : groups,
    id: 'admin',
    label: t('navigation.admin'),
  }
}
