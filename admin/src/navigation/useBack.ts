import { useCallback } from 'react'
import { usePhoneNavigation } from './PhoneNavigationContext'
import { useOpenRoute } from './useOpenRoute'

export type UseBackOptions = {
  replace?: boolean
  returnTo?: string | null
}

/**
 * Standard Back handler honoring the phone/native stack when mounted and
 * falling back to `fallbackPath` on a cold deep link or desktop view.
 */
export const useBack = (fallbackPath?: string, options?: UseBackOptions) => {
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()
  const replace = options?.replace ?? true
  const returnTo = options?.returnTo

  return useCallback(() => {
    if (navigation) {
      if (fallbackPath || returnTo !== undefined) {
        navigation.back({
          ...(fallbackPath ? { fallback: fallbackPath } : {}),
          ...(returnTo !== undefined ? { returnTo } : {}),
        })
      } else {
        navigation.performRouteBack()
      }
      return
    }
    const target = returnTo ?? fallbackPath
    if (target) void openRoute(target, replace ? { replace: true } : undefined)
  }, [fallbackPath, navigation, openRoute, replace, returnTo])
}
