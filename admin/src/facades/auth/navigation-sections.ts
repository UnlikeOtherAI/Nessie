import { useRef } from 'react'
import type { MeResponse, NavigationOrder } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useSessionQueryClient } from '../../providers/session-query-client'
import { authKeys } from './keys'
import { claimError } from '../../lib/claimed-errors'

export const useNavigationSections = () => {
  const { me, applyMeResponse } = useAuthSession()
  const api = useApiClient()
  const client = useSessionQueryClient()
  const teamId = me?.context.teamId
  const context = useRef(me)
  context.current = me
  const mutation = useMutation<MeResponse, Error, { teamId: string; order: NavigationOrder }>({
    mutationFn: input => api.patch('/api/auth/me/navigation-sections', input),
    scope: { id: 'user-preferences' },
    onMutate: () => client.cancelQueries({ queryKey: authKeys.me }),
    onError: claimError,
    onSuccess: async response => {
      if (context.current?.user.id !== response.user.id
        || context.current?.context.teamId !== response.context.teamId) return
      client.setQueryData(authKeys.me, response)
      await applyMeResponse(response)
    },
  }, client)
  const saved = teamId ? me?.user.preferences?.navigationSections?.[teamId] : undefined
  return {
    order: mutation.isPending && mutation.variables?.teamId === teamId ? mutation.variables.order : saved,
    save: (order: NavigationOrder) => { if (teamId) mutation.mutate({ teamId, order }) },
    saving: mutation.isPending,
    error: mutation.isError,
    saved: mutation.isSuccess,
    retry: () => {
      if (mutation.variables && mutation.variables.teamId === teamId) mutation.mutate(mutation.variables)
    },
  }
}
