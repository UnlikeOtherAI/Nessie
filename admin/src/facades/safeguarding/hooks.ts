import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  SafeguardingCaseConversation,
  SafeguardingCaseDetail,
  SafeguardingCaseList,
  SafeguardingCaseStatus,
  SafeguardingDecisionBody,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { safeguardingKeys } from './keys'

/**
 * Super users › Safeguarding (docs/standards/safeguarding-review.md). The
 * server refuses every read here to anybody but a super user who holds the
 * safeguarding flag; `enabled` only spares the request. Every read of a case
 * is recorded on it, so nothing here refetches on its own.
 */

/** A platform super user who also holds the safeguarding flag. */
export const useIsSafeguardingReviewer = (): boolean => {
  const { me } = useAuthSession()
  return me?.user.superAdmin === true && me.user.safeguardingReviewer === true
}

const casePath = (caseId: string): string => `/api/v1/identity/safeguarding/cases/${encodeURIComponent(caseId)}`

export const useSafeguardingCases = (status: SafeguardingCaseStatus, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SafeguardingCaseList>({
    enabled,
    queryKey: safeguardingKeys.list(status),
    queryFn: () => api.get(`/api/v1/identity/safeguarding/cases?status=${status}`),
  })
}

export const useSafeguardingCase = (caseId: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SafeguardingCaseDetail>({
    enabled: enabled && Boolean(caseId),
    queryKey: safeguardingKeys.case(caseId ?? ''),
    queryFn: () => api.get(casePath(caseId ?? '')),
    refetchOnWindowFocus: false,
  })
}

export const useSafeguardingConversation = (caseId: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery<SafeguardingCaseConversation>({
    enabled: enabled && Boolean(caseId),
    queryKey: safeguardingKeys.conversation(caseId ?? ''),
    queryFn: () => api.get(`${casePath(caseId ?? '')}/conversation`),
    refetchOnWindowFocus: false,
  })
}

export const useDecideSafeguardingCase = (caseId: string) => {
  const api = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: SafeguardingDecisionBody) =>
      api.post<SafeguardingCaseDetail>(`${casePath(caseId)}/decision`, body),
    onSuccess: (saved: SafeguardingCaseDetail) => {
      queryClient.setQueryData(safeguardingKeys.case(caseId), saved)
      void queryClient.invalidateQueries({ queryKey: safeguardingKeys.list('open') })
      void queryClient.invalidateQueries({ queryKey: safeguardingKeys.list('decided') })
    },
  })
}
