import { getPhoneTabRootPath } from './phone-navigation'

/** A contextual-menu selection returns to that menu on every layout. */
export const menuReturnState = (): { returnToMenu: true } => ({ returnToMenu: true })

export const readMenuReturnTo = (pathname: string, state: unknown): string | null => {
  if (typeof state !== 'object' || state === null || Array.isArray(state)
    || (state as Record<string, unknown>).returnToMenu !== true) return null
  const root = getPhoneTabRootPath(pathname)
  return root === '/channels' && pathname !== root ? root : null
}
