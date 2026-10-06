import { useEffect, useMemo } from 'react'

import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { ADMIN_NAV, isAdminNavItemActive, type AdminNavGroupId } from '../admin-nav-items'
import { useCookieBackedSidebarSections } from '../useCookieBackedSidebarSections'
import { adminGroupStartsCollapsed } from './buildAdminMenuModel'

const ADMIN_GROUP_IDS = ADMIN_NAV.map((group) => group.id)

const adminNavCookieName = (id: AdminNavGroupId) => `adminNavCollapsed-${id}`

const groupOf = (id: string): AdminNavGroupId | undefined =>
  ADMIN_GROUP_IDS.find((candidate) => groupExpansionId(candidate) === id)

/**
 * Remembers folds in cookies, but opens the active destination whenever its
 * route arrives so a deep link, Back, or reload never hides where the reader is.
 */
export const useAdminMenuExpansion = (pathname: string): SidebarMenuExpansionController => {
  const { collapsedSections, setSectionCollapsed, toggleSection } = useCookieBackedSidebarSections(
    ADMIN_GROUP_IDS,
    adminNavCookieName,
    (id) => {
      const group = ADMIN_NAV.find((candidate) => candidate.id === id)
      return group ? adminGroupStartsCollapsed(group, pathname) : false
    },
  )
  useEffect(() => {
    const activeGroup = ADMIN_NAV.find((group) =>
      group.items.some((item) => isAdminNavItemActive(item, pathname)),
    )
    if (activeGroup) setSectionCollapsed(activeGroup.id, false)
  }, [pathname, setSectionCollapsed])

  return useMemo(() => ({
    isExpanded: (id, fallback) => {
      const group = groupOf(id)
      return group ? !(collapsedSections[group] ?? false) : fallback
    },
    toggle: (id) => {
      const group = groupOf(id)
      if (group) toggleSection(group)
    },
  }), [collapsedSections, toggleSection])
}
