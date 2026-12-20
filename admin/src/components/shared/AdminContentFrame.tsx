import { createContext, useContext, type ComponentType } from 'react'

/**
 * What a page frame needs to know about the Admin area, supplied by the shell
 * that owns the Admin menu rather than imported from it.
 *
 * `PageBody`, `SettingsPanel` and `ScreenHeader` are shared and sit below the
 * layouts in the layer order, but the full-width Admin frame and the list of a
 * home's child destinations are decided by the menu's table. The shell hands those decisions down
 * through this context; outside it (a fixture, a test, a page mounted without
 * the shell) a frame is an ordinary full-width page with none of them.
 */
export type AdminContentFrame = {
  /**
   * The home a child destination was reached from, or null on a home,
   * a route-backed tab and outside Admin. A hook, because which
   * page is a group's home depends on what the viewer may see.
   */
  useHome: (pathname: string) => { path: string } | null
  /** True on an exact Admin home, which lists its child destinations. */
  isHome: (pathname: string) => boolean
  /** True anywhere under an Admin destination: the full-width content frame. */
  owns: (pathname: string) => boolean
  /** Translation key (`shell` namespace) for the Admin item owning this route. */
  itemTitleKey: (pathname: string) => string | undefined
  /** The home's child destinations, as link rows. */
  SectionLinks: ComponentType<{ pathname?: string }>
}

const never = (): boolean => false

const outsideAdmin: AdminContentFrame = {
  isHome: never,
  owns: never,
  itemTitleKey: () => undefined,
  useHome: () => null,
  SectionLinks: () => null,
}

const AdminContentFrameContext = createContext<AdminContentFrame>(outsideAdmin)

export const AdminContentFrameProvider = AdminContentFrameContext.Provider

export const useAdminContentFrame = (): AdminContentFrame => useContext(AdminContentFrameContext)
