import { createContext, useContext, type ComponentType, type ReactNode } from 'react'

/**
 * What a page frame needs to know about the Admin area, supplied by the shell
 * that owns the Admin menu rather than imported from it.
 *
 * `PageBody`, `SettingsPanel` and `ScreenHeader` are shared and sit below the
 * layouts in the layer order, but the full-width Admin frame, the list of a
 * home's child destinations and the personal/organisation scope control are
 * all decided by the menu's table. The shell hands those decisions down
 * through this context; outside it (a fixture, a test, a page mounted without
 * the shell) a frame is an ordinary full-width page with none of them.
 */
export type AdminContentFrame = {
  /**
   * The home a child destination was reached from — Agents for the Agent
   * Store — or null on a home itself and outside Admin. A hook, because which
   * page is a group's home depends on what the viewer may see.
   */
  useHome: (pathname: string) => { path: string } | null
  /** True on an exact Admin home, which lists its child destinations. */
  isHome: (pathname: string) => boolean
  /** True anywhere under an Admin destination: the full-width content frame. */
  owns: (pathname: string) => boolean
  /** The home's child destinations, as link rows. */
  SectionLinks: ComponentType<{ pathname?: string }>
  /** The page's tab strip, joined by the scope control where a group has one. */
  ScopeSwitch: ComponentType<{ pageTabs?: ReactNode; pathname: string }>
}

const never = (): boolean => false

const outsideAdmin: AdminContentFrame = {
  isHome: never,
  owns: never,
  useHome: () => null,
  SectionLinks: () => null,
  ScopeSwitch: ({ pageTabs }) => <>{pageTabs ?? null}</>,
}

const AdminContentFrameContext = createContext<AdminContentFrame>(outsideAdmin)

export const AdminContentFrameProvider = AdminContentFrameContext.Provider

export const useAdminContentFrame = (): AdminContentFrame => useContext(AdminContentFrameContext)
