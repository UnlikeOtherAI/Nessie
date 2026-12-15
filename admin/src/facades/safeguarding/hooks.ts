import type {
  SafeguardingCaseConversation,
  SafeguardingCaseDetail,
  SafeguardingCaseList,
  SafeguardingCaseStatus,
  SafeguardingDecisionBody,
} from '@nessie/schemas'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { safeguardingKeys } from './keys'

export const useIsSafeguardingReviewer = (): boolean => {
  const { me } = useAuthSession()
  return me?.user.superAdmin === true && me.user.safeguardingReviewer === true
}

const casePath = (caseId: string): string => `/api/v1/identity/safeguarding/cases/${encodeURIComponent(caseId)}`

export const useSafeguardingCases = (status: SafeguardingCaseStatus, enabled: boolean) =>
  useApiQuery<SafeguardingCaseList>({
    enabled,
    path: `/api/v1/identity/safeguarding/cases?status=${status}`,
    queryKey: safeguardingKeys.list(status),
  })

export const useSafeguardingCase = (caseId: string | undefined, enabled: boolean) =>
  useApiQuery<SafeguardingCaseDetail>({
    enabled: enabled && Boolean(caseId),
    path: casePath(caseId ?? ''),
    queryKey: safeguardingKeys.case(caseId ?? ''),
    refetchOnWindowFocus: false,
  })

export const useSafeguardingConversation = (caseId: string | undefined, enabled: boolean) =>
  useApiQuery<SafeguardingCaseConversation>({
    enabled: enabled && Boolean(caseId),
    path: `${casePath(caseId ?? '')}/conversation`,
    queryKey: safeguardingKeys.conversation(caseId ?? ''),
    refetchOnWindowFocus: false,
  })

export const useDecideSafeguardingCase = (caseId: string) =>
  useApiMutation<SafeguardingCaseDetail, SafeguardingDecisionBody>({
    mutationFn: (api, body) => api.post(`${casePath(caseId)}/decision`, body),
    onSuccess: (saved, _vars, { queryClient }) => {
      queryClient.setQueryData(safeguardingKeys.case(caseId), saved)
      void queryClient.invalidateQueries({ queryKey: safeguardingKeys.list('open') })
      void queryClient.invalidateQueries({ queryKey: safeguardingKeys.list('decided') })
    },
  })
