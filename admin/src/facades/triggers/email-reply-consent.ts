import { useQuery, useQueryClient } from '@tanstack/react-query'
import { EmailTriggerReplyConsentViewSchema, type EmailTriggerAccountReference } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { triggerKeys } from './keys'

export const EMAIL_REPLY_DURATIONS = ['10m', 'today', '30d', 'forever'] as const
export type EmailReplyDuration = (typeof EMAIL_REPLY_DURATIONS)[number]
export const DEFAULT_EMAIL_REPLY_DURATION: EmailReplyDuration = '30d'

const consentPath = (triggerId: string) => `/api/v1/workflows/triggers/${triggerId}/email-replies`

export const useEmailReplyConsent = (triggerId: string) => {
  const api = useApiClient()
  return useQuery({ queryKey: triggerKeys.emailReplyConsent(triggerId),
    queryFn: async () => EmailTriggerReplyConsentViewSchema.parse(await api.get(consentPath(triggerId))) })
}

/** Answers a request that is already waiting: the agent's, or a stopped one. */
export const useEmailReplyConsentAction = (triggerId: string) => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async (action: { kind: 'approve'; consentId: string; duration: EmailReplyDuration }
    | { kind: 'revoke'; consentId: string }) => api.post(`${consentPath(triggerId)}/${action.consentId}/${action.kind}`,
    action.kind === 'approve' ? { duration: action.duration } : {}),
  onSuccess: () => cache.invalidateQueries({ queryKey: triggerKeys.emailReplyConsent(triggerId) }) })
}

/**
 * The owner's own Allow, the editor's Save included: the existing request and
 * approve routes, in that order, for exactly the request this press created.
 * Approval stays a human route; an agent can only make the request.
 */
export const useAllowEmailReplies = () => {
  const api = useApiClient()
  const cache = useQueryClient()
  return useMutation({ mutationFn: async ({ triggerId, senderAccount, projectId, duration }: {
    triggerId: string; senderAccount: EmailTriggerAccountReference; projectId?: string; duration: EmailReplyDuration
  }) => {
    const requested = EmailTriggerReplyConsentViewSchema.parse(await api.post(`${consentPath(triggerId)}/request`,
      { senderAccount, ...(projectId ? { projectId } : {}) }))
    const request = requested.requests.find(row => row.state === 'pending'
      && row.scope.senderAccount.kind === senderAccount.kind && row.scope.senderAccount.id === senderAccount.id
      && row.scope.projectId === projectId)
    if (!request) throw new Error('The reply permission request was not found.')
    return EmailTriggerReplyConsentViewSchema.parse(await api.post(`${consentPath(triggerId)}/${request.id}/approve`,
      { duration }))
  }, onSettled: (_data, _error, input) => cache.invalidateQueries({
    queryKey: triggerKeys.emailReplyConsent(input.triggerId) }) })
}
