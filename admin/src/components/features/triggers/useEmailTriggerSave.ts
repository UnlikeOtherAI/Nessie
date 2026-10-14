import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useConfigureEmailTrigger, useEmailTriggerSetupOptions } from '../../../facades/triggers/email-trigger-setup'
import { useNavigate } from 'react-router-dom'
import { triggerUrl } from '../../../facades/alerts/trigger-url'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { SavedAgentTrigger } from '../../../facades/triggers/hooks'
import type { TriggerFormState } from './trigger-config'
import { emailAccountChoice } from './email-trigger-form'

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
  const save = useConfigureEmailTrigger()
  const navigate = useNavigate()
  const options = useEmailTriggerSetupOptions(form.agentId, enabled)
  const account = form.email ? emailAccountChoice(form.email, options.data) : undefined
  const readBlocked = enabled && account?.readerEligible === false
    && (personalAssistant || form.email?.replyBehavior === 'review')
  return { isPending: save.isPending, readBlocked, submit: async (form: TriggerFormState, personalAssistant: boolean,
    pinnedChannelId?: string, pinnedThreadId?: string) => {
    const state = form.email
    if (!state?.account) { setError(t('emailReceived.chooseMailbox')); return }
    const clientsRole = !personalAssistant && state.replyBehavior !== 'review'
    if (!clientsRole && account?.readerEligible === false) { setError(t('emailReceived.readAccessRequired')); return }
    if (!clientsRole && !form.name.trim()) { setError(t('errors.nameRequired')); return }
    if (personalAssistant && state.replyBehavior !== 'review' && !state.senderAccount) {
      setError(t('emailReceived.chooseCorrespondent')); return
    }
    const targetChannelId = personalAssistant
      ? pinnedChannelId || form.targetChannelId : form.targetChannelId || pinnedChannelId
    const targetThreadId = pinnedThreadId && (!form.targetChannelId || form.targetChannelId === pinnedChannelId)
      ? pinnedThreadId : undefined
    try {
      const saved = await save.mutateAsync({ agentId: form.agentId, account: state.account,
        senderAccount: state.senderAccount, name: form.name.trim() || t('emailReceived.label'),
        instructions: clientsRole ? '' : form.prompt ?? '', replyBehavior: state.replyBehavior,
        ...(!clientsRole && targetChannelId ? { targetChannelId } : {}),
        ...(!clientsRole && targetThreadId ? { targetThreadId } : {}) })
      if (saved.kind === 'clients') {
        closeSaved()
        void navigate(saved.source.settingsUrl)
      } else if (personalAssistant && state.replyBehavior === 'automatic') {
        closeSaved()
        void navigate(triggerUrl(saved.trigger.id))
      } else { onSaved(saved.trigger); closeSaved() }
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'EMAIL_TRIGGER_DESTINATION_MEMBERSHIP_REQUIRED'
        && targetChannelId) onJoinRequired(targetChannelId)
      const key = error instanceof ApiClientError && error.code ? emailTriggerSetupErrorKeys[error.code] : undefined
      setError(key ? t(key) : formErrorMessage(error, t('errors.saveFailed')))
    }
  } }
}
