import type { AdminContentFrame } from '../../components/shared/AdminContentFrame'
import { AdminSectionLinks } from './AdminSectionLinks'
import { useAdminNavViewer } from './admin-menu/useAdminNavViewer'
import {
  ADMIN_NAV,
  adminNavItemTranslationKey,
  getAdminNavHome,
  isAdminNavGroupVisible,
  isAdminNavItemActive,
} from './admin-nav-items'

/**
 * A group's other destinations are reached from its home's link rows, so the
 * home is where their Back leads. Shared home tabs have no sibling home to go
 * back to.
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

const itemTitleKey = (pathname: string): string | undefined => {
  let matched: { path: string } | undefined
  for (const group of ADMIN_NAV) {
    for (const item of group.items) {
      if (isAdminNavItemActive(item, pathname)
        && (!matched || item.path.length > matched.path.length)) {
        matched = item
      }
    }
  }
  return matched ? adminNavItemTranslationKey(matched.path) : undefined
}

/** The Admin menu's answers to the page frame's questions; one stable value. */
export const adminContentFrame: AdminContentFrame = {
  isHome: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => item.path === pathname)),
  owns: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => isAdminNavItemActive(item, pathname))),
  itemTitleKey,
  useHome: useAdminHome,
  SectionLinks: AdminSectionLinks,
}
