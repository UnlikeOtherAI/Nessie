import type { AdminContentFrame } from '../../components/shared/AdminContentFrame'
import { AdminScopeSwitch } from './AdminScopeSwitch'
import { AdminSectionLinks } from './AdminSectionLinks'
import { ADMIN_NAV, isAdminNavItemActive } from './admin-nav-items'

/** The Admin menu's answers to the page frame's questions; one stable value. */
export const adminContentFrame: AdminContentFrame = {
  isHome: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => item.path === pathname)),
  owns: (pathname) => ADMIN_NAV.some((group) =>
    group.items.some((item) => isAdminNavItemActive(item, pathname))),
  SectionLinks: AdminSectionLinks,
  ScopeSwitch: AdminScopeSwitch,
}
