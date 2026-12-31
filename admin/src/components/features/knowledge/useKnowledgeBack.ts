import { useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'

/** Return to the exact folder we just left or to a verified Channels sender. */
export const useKnowledgeBack = () => {
  const navigation = usePhoneNavigation()
  const { state } = useLocation()
  const origin = state?.interfaceChatOriginKey
  return useCallback((folder?: string) => {
    if (!navigation) return false
    if (typeof origin === 'string' && navigation.popIfPrevious({ key: origin })) return true
    return folder !== undefined && navigation.popIfPrevious({ path: folder })
  }, [navigation, origin])
}
