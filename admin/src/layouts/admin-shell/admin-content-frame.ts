import type { AdminContentFrame } from '../../components/shared/AdminContentFrame'
import { AdminScopeSwitch } from './AdminScopeSwitch'
import { AdminSectionLinks } from './AdminSectionLinks'
import { useAdminNavViewer } from './admin-menu/useAdminNavViewer'
import { ADMIN_NAV, getAdminNavHome, isAdminNavGroupVisible, isAdminNavItemActive } from './admin-nav-items'

/**
 * A group's other destinations are reached from its home's link rows, so the
 * home is where their Back leads. A scope group's items are one page at two
 * audiences, switched in place. Shared home tabs likewise have no sibling
 * home to go back to.
 */
const useAdminHome = (pathname: string): { path: string } | null => {
  const viewer = useAdminNavViewer()
  const group = ADMIN_NAV.find((candidate) =>
    !candidate.navigationMode
    && isAdminNavGroupVisible(candidate, viewer)
    && candidate.items.some((item) => item.path === pathname))
  const item = group?.items.find((candidate) => candidate.path === pathname)
  const home = item?.parentPath ? { path: item.parentPath } : group ? getAdminNavHome(group, viewer) : undefined
  return home && home.path !== pathname ? { path: home.path } : null
}

/** The Admin menu's answers to the page frame's questions; one stable value. */
export const adminContentFrame: AdminContentFrame = {
  isHome: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => item.path === pathname)),
  owns: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => isAdminNavItemActive(item, pathname))),
  useHome: useAdminHome,
  SectionLinks: AdminSectionLinks,
  ScopeSwitch: AdminScopeSwitch,
}
