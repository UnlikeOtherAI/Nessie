import { useCallback, useMemo } from 'react'
import { useLocation } from 'react-router-dom'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePhoneNavigation } from '../../../navigation/PhoneNavigationContext'
import type { WorkflowDesignerLocationState } from '../../../lib/workflow-designer/types'

const WORKFLOWS_TAB = '/admin/automations?tab=workflows'

/**
 * The designer's shared smart Back: an explicit return address wins, else a
 * real previous entry is popped, else the list replaces the cold deep link.
 * Used by the designer's header and by the access screen that stands in for it.
 */
export const useWorkflowDesignerBack = (): (() => void) => {
  const navigate = useOpenRoute()
  const navigation = usePhoneNavigation()
  const { state } = useLocation()

  const locationState = useMemo<WorkflowDesignerLocationState>(() => {
    if (!state || typeof state !== 'object') return {}
    const candidate = state as WorkflowDesignerLocationState
    return {
      returnTo: typeof candidate.returnTo === 'string' ? candidate.returnTo : undefined,
      returnToState: candidate.returnToState,
    }
  }, [state])

  return useCallback(() => {
    if (navigation) {
      navigation.back({
        returnTo: locationState.returnTo,
        returnToState: locationState.returnToState,
        fallback: WORKFLOWS_TAB,
      })
      return
    }
    void navigate(locationState.returnTo ?? WORKFLOWS_TAB, {
      replace: true,
      state: locationState.returnToState,
    })
  }, [navigate, navigation, locationState.returnTo, locationState.returnToState])
}
