import { EmailTriggerReplyConsentViewSchema, type EmailTriggerAccountReference } from '@nessie/schemas'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { triggerKeys } from './keys'

export const EMAIL_REPLY_DURATIONS = ['10m', 'today', '30d', 'forever'] as const
export type EmailReplyDuration = (typeof EMAIL_REPLY_DURATIONS)[number]
export const DEFAULT_EMAIL_REPLY_DURATION: EmailReplyDuration = '30d'

const consentPath = (triggerId: string) => `/api/v1/workflows/triggers/${triggerId}/email-replies`

export const useEmailReplyConsent = (triggerId: string) =>
  useApiQuery({
    queryKey: triggerKeys.emailReplyConsent(triggerId),
    queryFn: async (api) => EmailTriggerReplyConsentViewSchema.parse(await api.get(consentPath(triggerId))),
  })

/** Answers a request that is already waiting: the agent's, or a stopped one. */
export const useEmailReplyConsentAction = (triggerId: string) =>
  useApiMutation({
    mutationFn: async (api, action: { kind: 'approve'; consentId: string; duration: EmailReplyDuration }
      | { kind: 'revoke'; consentId: string }) => api.post(`${consentPath(triggerId)}/${action.consentId}/${action.kind}`,
      action.kind === 'approve' ? { duration: action.duration } : {}),
    waitForInvalidation: true,
    invalidate: [triggerKeys.emailReplyConsent(triggerId)],
  })

/**
 * The owner's own Allow, the editor's Save included: the existing request and
 * approve routes, in that order, for exactly the request this press created.
 * Approval stays a human route; an agent can only make the request.
 */
export const useAllowEmailReplies = () =>
  useApiMutation({
    mutationFn: async (api, { triggerId, senderAccount, projectId, duration }: {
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
    },
    onSettled: (_data, _error, input, { queryClient }) =>
      queryClient.invalidateQueries({ queryKey: triggerKeys.emailReplyConsent(input.triggerId) }),
  })
