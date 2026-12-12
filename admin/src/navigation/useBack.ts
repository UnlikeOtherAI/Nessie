import { useCallback } from 'react'
import { usePhoneNavigation } from './PhoneNavigationContext'
import { useOpenRoute } from './useOpenRoute'

/**
 * Standard Back handler honoring the phone/native stack when mounted and
 * falling back to `fallbackPath` on a cold deep link or desktop view.
 */
export const useBack = (fallbackPath?: string) => {
  const navigation = usePhoneNavigation()
  const openRoute = useOpenRoute()

  return useCallback(() => {
    if (navigation) {
      if (fallbackPath) navigation.back({ fallback: fallbackPath })
      else navigation.performRouteBack()
      return
    }
    if (fallbackPath) void openRoute(fallbackPath, { replace: true })
  }, [fallbackPath, navigation, openRoute])
}
