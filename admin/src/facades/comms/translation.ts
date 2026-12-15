import {
  CommsContactLanguagePolicySchema,
  CommsConversationTranslationStateSchema,
  CommsTranslationResultSchema,
  CommsTranslationSettingsSchema,
  type CommsContactLanguagePolicy,
  type CommsConversationTranslationState,
  type CommsTranslationResult,
  type UpdateCommsTranslationSettings,
} from '@nessie/schemas'
import { commsContactKeys } from '../comms-contacts/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const path = (value: string) => encodeURIComponent(value)
const quiet = () => undefined

export const useCommsTranslationSettings = () =>
  useApiQuery({
    queryFn: async (api) => CommsTranslationSettingsSchema.parse(await api.get('/api/v1/comms/translation/settings')),
    queryKey: customerCommsKeys.translationSettings(),
  })

export const useUpdateCommsTranslationSettings = () =>
  useApiMutation({
    mutationFn: async (api, input: UpdateCommsTranslationSettings) =>
      CommsTranslationSettingsSchema.parse(await api.patch('/api/v1/comms/translation/settings', input)),
    onError: quiet,
    onSuccess: (settings, _v, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.translationSettings(), settings)
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
  })

export const useUpdateContactLanguagePolicy = (contactId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [commsContactKeys.detail(contactId), customerCommsKeys.all],
    mutationFn: async (api, input: CommsContactLanguagePolicy) =>
      CommsContactLanguagePolicySchema.parse(
        await api.put(`/api/v1/comms/contacts/${path(contactId)}/language-policy`, input),
      ),
    onError: quiet,
  })

export const useUpdateConversationTranslation = (conversationId: string) =>
  useApiMutation({
    mutationFn: async (api, input: Pick<CommsConversationTranslationState, 'mode' | 'targetLanguage'>) =>
      CommsConversationTranslationStateSchema.parse(
        await api.patch(`/api/v1/comms/conversations/${path(conversationId)}/translation`, input),
      ),
    onError: quiet,
    onSuccess: (translation, _v, { queryClient }) =>
      queryClient.setQueryData(customerCommsKeys.conversation(conversationId), (current: unknown) =>
        !current || typeof current !== 'object' ? current : { ...current, translation }),
  })

export const useTranslateMessage = (
  conversationId: string,
  messageId: string,
  targetLanguage: string | null,
  enabled: boolean,
) =>
  useApiQuery({
    enabled: enabled && targetLanguage !== null,
    queryFn: async (api) =>
      CommsTranslationResultSchema.parse(
        await api.post(
          `/api/v1/comms/conversations/${path(conversationId)}/messages/${path(messageId)}/translation`,
          { targetLanguage },
        ),
      ),
    queryKey: customerCommsKeys.messageTranslation(conversationId, messageId, targetLanguage),
    staleTime: Infinity,
  })

export const useTranslateReply = (conversationId: string) =>
  useApiMutation<CommsTranslationResult, { body: string; targetLanguage: string }>({
    mutationFn: async (api, input) =>
      CommsTranslationResultSchema.parse(
        await api.post(`/api/v1/comms/conversations/${path(conversationId)}/reply-translation`, input),
      ),
    onError: quiet,
  })
