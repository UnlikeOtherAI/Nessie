import { getPhoneTabRootPath } from './phone-navigation'

/** A contextual-menu selection returns to that menu on every layout. */
export const menuReturnState = (): { returnToMenu: true } => ({ returnToMenu: true })

/** A deliberate menu visit must survive the wide Channels default-room redirect. */
export const menuRootState = (): { holdMenuRoot: true } => ({ holdMenuRoot: true })

export const readMenuRootHold = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && !Array.isArray(state)
  && (state as Record<string, unknown>).holdMenuRoot === true

/** Keep the menu as the immediate browser-history predecessor of its selection. */
export const menuSelectionHistory = (
  pathname: string,
  previousPathname: string | null,
  root: string,
  state?: unknown,
): 'push' | 'replace' | 'replace-root-then-push' => {
  // A person can select a row while Channels is still resolving its default
  // room. Make that history entry an explicit menu visit before leaving it.
  if (pathname === root && root === '/channels' && !readMenuRootHold(state)) return 'replace-root-then-push'
  if (pathname === root) return 'push'
  if (previousPathname === root) return 'replace'
  return 'replace-root-then-push'
}

export const readMenuReturnTo = (pathname: string, state: unknown): string | null => {
  if (typeof state !== 'object' || state === null || Array.isArray(state)
    || (state as Record<string, unknown>).returnToMenu !== true) return null
  const root = getPhoneTabRootPath(pathname)
  return root === '/channels' && pathname !== root ? root : null
}
