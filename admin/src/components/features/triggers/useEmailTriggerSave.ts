import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import type { TriggerConversationChoice } from '@nessie/schemas'
import { useConfigureEmailTrigger, useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { DEFAULT_EMAIL_REPLY_DURATION, useAllowEmailReplies } from '../../../facades/triggers/email-reply-consent'

import { agentKeys } from '../../../facades/agents/keys'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SavedAgentTrigger } from '../../../facades/triggers/hooks'
import type { TriggerFormState } from './trigger-config'
import { emailAccountChoice, emailTriggerDestination, isClientsEmailRole } from './email-trigger-form'

export const emailTriggerSetupErrorKeys: Readonly<Record<string, string>> = {
  EMAIL_TRIGGER_INBOX_OVERRIDE: 'emailReceived.routingConflict',
  EMAIL_TRIGGER_READER_CONFLICT: 'emailReceived.routingConflict',
  EMAIL_TRIGGER_DESTINATION_UNAVAILABLE: 'emailReceived.destinationUnavailable',
  EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED: 'emailReceived.destinationJoinRequired',
  EMAIL_TRIGGER_DESTINATION_CONFLICT: 'emailReceived.destinationConflict',
  EMAIL_TRIGGER_CORRESPONDENT_REQUIRED: 'emailReceived.chooseCorrespondent',
  EMAIL_TRIGGER_AUTOMATIC_UNAVAILABLE: 'emailReceived.automaticUnavailable',
  EMAIL_TRIGGER_UNAVAILABLE: 'emailReceived.sourceUnavailable',
  EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE: 'emailReceived.sourceError',
  EMAIL_TRIGGER_READER_ACCESS_REQUIRED: 'emailReceived.readAccessRequired',
}

/** Email setup effects stay beside their one writer, while the common dialog owns the draft. */
export const useEmailTriggerSave = ({ onSaved, closeSaved, setError, onJoinRequired,
  form, enabled, personalAssistant }: {
  onSaved: (trigger: SavedAgentTrigger) => void
  closeSaved: () => void
  setError: (message: string) => void
  onJoinRequired: (channelId: string) => void
  form: TriggerFormState; enabled: boolean; personalAssistant: boolean
}) => {
  const { t } = useTranslation('triggers')
  const { t: replyText } = useTranslation('emailTriggerReplies')
  const save = useConfigureEmailTrigger()
  const allow = useAllowEmailReplies()
  const navigate = useOpenRoute()
  const cache = useQueryClient()
  const options = useEmailTriggerSetupOptions(form.agentId, enabled)
  const account = form.email ? emailAccountChoice(form.email, options.data) : undefined
  const readBlocked = enabled && account?.readerEligible === false
    && (personalAssistant || form.email?.replyBehavior === 'review')
  return { isPending: save.isPending || allow.isPending, readBlocked, submit: async (form: TriggerFormState,
    personalAssistant: boolean, pinnedChannelId?: string, pinnedThreadId?: string,
    /** Where a watch that posts into an agent DM reports: a conversation of its own, or here. */
    conversation?: TriggerConversationChoice) => {
    const state = form.email
    if (!state?.account) { setError(t('emailReceived.chooseMailbox')); return }
    const clientsRole = isClientsEmailRole(personalAssistant, state.replyBehavior)
    if (!clientsRole && account?.readerEligible === false) { setError(t('emailReceived.readAccessRequired')); return }
    if (!clientsRole && !form.name.trim()) { setError(t('errors.nameRequired')); return }
    const senderAccount = personalAssistant && state.replyBehavior !== 'review' ? state.senderAccount : undefined
    if (personalAssistant && state.replyBehavior !== 'review' && !senderAccount) {
      setError(t('emailReceived.chooseCorrespondent')); return
    }
    const { targetChannelId, targetThreadId } = emailTriggerDestination({
      formChannelId: form.targetChannelId, personalAssistant, pinnedChannelId, pinnedThreadId })
    let saved: Awaited<ReturnType<typeof save.mutateAsync>>
    try {
      saved = await save.mutateAsync({ agentId: form.agentId, account: state.account,
        senderAccount, name: form.name.trim() || t('emailReceived.label'),
        instructions: clientsRole ? '' : form.prompt ?? '', replyBehavior: state.replyBehavior,
        ...(!clientsRole && targetChannelId ? { targetChannelId } : {}),
        ...(!clientsRole && targetThreadId ? { targetThreadId } : {}),
        ...(!clientsRole && conversation ? { conversation } : {}) })
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED'
        && targetChannelId) onJoinRequired(targetChannelId)
      const key = error instanceof ApiClientError && error.code ? emailTriggerSetupErrorKeys[error.code] : undefined
      // A routing refusal means the options were stale: reread them so the Inbox line can offer its press.
      if (key === 'emailReceived.routingConflict') {
        void cache.invalidateQueries({ queryKey: agentKeys.emailTriggerOptions(form.agentId) })
      }
      setError(key ? t(key) : formErrorMessage(error, t('errors.saveFailed')))
      return
    }
    if (saved.kind === 'clients') {
      closeSaved()
      void navigate(saved.source.settingsUrl)
      return
    }
    if (personalAssistant && state.replyBehavior === 'automatic' && senderAccount) {
      // The owner's Save is the approval of what the editor showed. A refusal
      // leaves the dialog open; Save again reuses the same saved watch.
      try {
        await allow.mutateAsync({ triggerId: saved.trigger.id, senderAccount,
          duration: state.replyDuration ?? DEFAULT_EMAIL_REPLY_DURATION })
      } catch (error) {
        setError(error instanceof ApiClientError && error.code === 'EMAIL_REPLY_PERMISSION_EXISTS'
          ? replyText('conflict') : formErrorMessage(error, replyText('failed')))
        return
      }
      closeSaved()
      void navigate(triggerUrl(saved.trigger.id))
      return
    }
    onSaved(saved.trigger)
    closeSaved()
  } }
}
