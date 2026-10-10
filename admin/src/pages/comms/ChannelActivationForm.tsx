import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../components/shared/FormControls'
import { FormField } from '../../components/shared/FormField'
import { useCommsManagement } from '../../facades/comms/management'
import { draftKey, useDraft } from '../../navigation/useDraft'

/**
 * A shared mailbox's handover: sending moves to Nessie only once the person
 * records when the previous sender stopped. Email only — a Facebook or
 * Instagram channel has nothing to hand over and uses its Replies switch.
 */
export const ChannelActivationForm = ({ endpointId }: { endpointId: string }) => {
  const { t } = useTranslation('comms')
  const management = useCommsManagement(endpointId)
  const draft = useDraft(draftKey('comms-activation', endpointId), {
    initial: { priorSenderStoppedAt: '', handoverReference: '' },
    local: { debounceMs: 300 },
  })
  const [error, setError] = useState('')
  const activate = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    try {
      await management.activate.mutateAsync({
        handoverReference: draft.draft.handoverReference.trim(),
        priorSenderStoppedAt: new Date(draft.draft.priorSenderStoppedAt).toISOString(),
      })
      draft.clear()
    } catch { setError(t('accounts.activateError')) }
  }
  return (
    <form className="space-y-3 border-t border-[color:var(--sep)] py-4" onSubmit={(event) => void activate(event)}>
      <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('accounts.activateTitle')}</h3>
      <p className="text-sm text-[color:var(--tx3)]">{t('accounts.activateHelp')}</p>
      <FormField help={t('accounts.priorSenderStoppedHelp')} label={t('accounts.priorSenderStopped')} required>
        <Input
          onChange={(event) => draft.setDraft({ ...draft.draft, priorSenderStoppedAt: event.target.value })}
          required
          type="datetime-local"
          value={draft.draft.priorSenderStoppedAt}
        />
      </FormField>
      <FormField help={t('accounts.handoverReferenceHelp')} label={t('accounts.handoverReference')} required>
        <Input
          minLength={8}
          onChange={(event) => draft.setDraft({ ...draft.draft, handoverReference: event.target.value })}
          required
          value={draft.draft.handoverReference}
        />
      </FormField>
      <button className="admin-button admin-button-primary" disabled={management.activate.isPending} type="submit">{t('accounts.activate')}</button>
      {error ? <p role="alert" className="text-sm text-[color:var(--danger-text)]">{error}</p> : null}
    </form>
  )
}
