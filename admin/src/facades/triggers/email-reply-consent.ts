import { useQuery, useQueryClient } from '@tanstack/react-query'
import { EmailTriggerReplyConsentViewSchema, type EmailTriggerAccountReference } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { triggerKeys } from './keys'

export const useEmailReplyConsent = (triggerId: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: triggerKeys.emailReplyConsent(triggerId),
    queryFn: async () => EmailTriggerReplyConsentViewSchema.parse(
      await api.get(`/api/triggers/${triggerId}/email-replies`)) })
}
export const useEmailReplyConsentAction = (triggerId: string) => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (action: { kind: 'request'; senderAccount: EmailTriggerAccountReference;
    projectId?: string } | { kind: 'approve'; consentId: string; duration: '10m' | 'today' | '30d' | 'forever' }
      | { kind: 'revoke'; consentId: string }) => {
    const path = `/api/triggers/${triggerId}/email-replies`
    if (action.kind === 'request') return api.post(`${path}/request`, { senderAccount: action.senderAccount,
      ...(action.projectId ? { projectId: action.projectId } : {}) })
    return api.post(`${path}/${action.consentId}/${action.kind}`,
      action.kind === 'approve' ? { duration: action.duration } : {})
  }, onSuccess: () => cache.invalidateQueries({ queryKey: triggerKeys.emailReplyConsent(triggerId) }) })
}
