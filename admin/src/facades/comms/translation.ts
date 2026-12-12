import { useQuery, useQueryClient } from '@tanstack/react-query'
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

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'
import { commsContactKeys } from '../comms-contacts/keys'

const path = (value: string) => encodeURIComponent(value)

export const useCommsTranslationSettings = () => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.translationSettings(),
    queryFn: async () => CommsTranslationSettingsSchema.parse(
      await api.get('/api/v1/comms/translation/settings'),
    ),
  })
}

export const useUpdateCommsTranslationSettings = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: UpdateCommsTranslationSettings) =>
      CommsTranslationSettingsSchema.parse(await api.patch('/api/v1/comms/translation/settings', input)),
    onSuccess: (settings) => {
      client.setQueryData(customerCommsKeys.translationSettings(), settings)
      void client.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
    onError: () => undefined,
  })
}

export const useUpdateContactLanguagePolicy = (contactId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: CommsContactLanguagePolicy) =>
      CommsContactLanguagePolicySchema.parse(await api.put(
        `/api/v1/comms/contacts/${path(contactId)}/language-policy`,
        input,
      )),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: commsContactKeys.detail(contactId) }),
        client.invalidateQueries({ queryKey: customerCommsKeys.all }),
      ])
    },
    onError: () => undefined,
  })
}

export const useUpdateConversationTranslation = (conversationId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: Pick<CommsConversationTranslationState, 'mode' | 'targetLanguage'>) =>
      CommsConversationTranslationStateSchema.parse(await api.patch(
        `/api/v1/comms/conversations/${path(conversationId)}/translation`,
        input,
      )),
    onSuccess: (translation) => client.setQueryData(
      customerCommsKeys.conversation(conversationId),
      (current: unknown) => {
        if (!current || typeof current !== 'object') return current
        return { ...current, translation }
      },
    ),
    onError: () => undefined,
  })
}

export const useTranslateMessage = (
  conversationId: string,
  messageId: string,
  targetLanguage: string | null,
  enabled: boolean,
) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.messageTranslation(conversationId, messageId, targetLanguage),
    enabled: enabled && targetLanguage !== null,
    queryFn: async () => CommsTranslationResultSchema.parse(await api.post(
      `/api/v1/comms/conversations/${path(conversationId)}/messages/${path(messageId)}/translation`,
      { targetLanguage },
    )),
    staleTime: Infinity,
  })
}

export const useTranslateReply = (conversationId: string) => {
  const api = useApiClient()
  return useMutation<CommsTranslationResult, Error, { body: string; targetLanguage: string }>({
    mutationFn: async (input) => CommsTranslationResultSchema.parse(await api.post(
      `/api/v1/comms/conversations/${path(conversationId)}/reply-translation`,
      input,
    )),
    onError: () => undefined,
  })
}
