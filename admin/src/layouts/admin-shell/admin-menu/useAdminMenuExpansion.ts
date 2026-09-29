import { useMemo } from 'react'

import { groupExpansionId, type SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { ADMIN_NAV, type AdminNavGroupId } from '../admin-nav-items'
import { useCookieBackedSidebarSections } from '../useCookieBackedSidebarSections'
import { adminGroupStartsCollapsed } from './buildAdminMenuModel'

const ADMIN_GROUP_IDS = ADMIN_NAV.map((group) => group.id)

const adminNavCookieName = (id: AdminNavGroupId) => `adminNavCollapsed-${id}`

const groupOf = (id: string): AdminNavGroupId | undefined =>
  ADMIN_GROUP_IDS.find((candidate) => groupExpansionId(candidate) === id)

/**
 * Which of Admin's groups are open, from the cookie each has always been
 * remembered in. Where a group starts before the reader has ever folded it is
 * read once, when the menu mounts, from the page they arrived on.
 */
export const useAdminMenuExpansion = (pathname: string): SidebarMenuExpansionController => {
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    ADMIN_GROUP_IDS,
    adminNavCookieName,
    (id) => {
      const group = ADMIN_NAV.find((candidate) => candidate.id === id)
      return group ? adminGroupStartsCollapsed(group, pathname) : false
    },
  )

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
