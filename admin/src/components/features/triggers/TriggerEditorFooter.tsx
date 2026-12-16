import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { isRepositorySetupChannel } from '../../../lib/repository-setup-channel'
import type { ChannelRecord } from '../../../lib/api-client'
import type { AutosaveState } from '../../../hooks/useAutosave'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { SaveStatus } from '../../shared/SaveStatus'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'

/**
 * Metadata and the closing row of the shared builder. A create ends with
 * Cancel and Create trigger; a saved trigger saves as it changes, so its row
 * is the one save status and Close. Derived sources own their state elsewhere.
 */
export const TriggerEditorFooter = ({ form, setForm, error, submitting, mode,
  managedEmailSource, saveBlocked, joinChannelId, onCancel, autosave, targetChannel }: {
  form: TriggerFormState; setForm: Dispatch<SetStateAction<TriggerFormState>>; error: string | null
  submitting: boolean; mode: 'edit' | 'create'; managedEmailSource: boolean; onCancel: () => void
  targetChannel?: ChannelRecord
  saveBlocked?: boolean
  joinChannelId?: string | null
  autosave?: { state: AutosaveState; held: boolean; retry: () => void }
}) => {
  const { t } = useTranslation('triggers')
  const { t: commonText } = useTranslation('common')
  const event = form.triggerType === 'event' ? form.internalEvent : undefined
  const incomplete = event?.event === 'clients.support_triage'
    && ['endpointId', 'projectId', 'boardId'].some(key => !event.values[key])
  const joinLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => { if (joinChannelId) joinLink.current?.focus() }, [joinChannelId])
  if (form.triggerType === 'webhook' && form.targetKind === 'agent' && form.webhook?.source === 'repository') {
    const projectChannel = isRepositorySetupChannel(targetChannel)
    return <div className="flex flex-wrap items-center justify-end gap-2">
      {!projectChannel && <p className="mr-auto text-sm text-[color:var(--tx2)]">{t('repository.chooseChannel')}</p>}
      <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">{t('editor.cancel')}</button>
      {projectChannel && form.agentId ? <Link className="admin-button admin-button-primary"
        to={'/channels/' + form.targetChannelId + '?repositorySetup=' + form.agentId}>
        {t('repository.open')}
      </Link> : null}
    </div>
  }
  const join = joinChannelId ? <Link ref={joinLink} data-testid="email-join-channel" className="admin-link mt-2 block"
    to={'/channels/' + joinChannelId}>
    {t('emailReceived.openChannelToJoin')}
  </Link> : null
  // An edit's refusal is said on its status line; a rule it is waiting on, like a create's, above it.
  const notice = error && (mode === 'create' || autosave?.held)
  return <>
    {!managedEmailSource ? <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="trigger-description">
        {t('editor.description')} <span className="normal-case tracking-normal opacity-70">{t('editor.optional')}</span>
      </label>
      <textarea className="admin-input min-h-20" id="trigger-description" value={form.description}
        onChange={event => setForm(current => ({ ...current, description: event.target.value }))}
        placeholder={t('editor.notesPlaceholder')} />
    </div> : null}
    {notice ? <Notice padding="lg" radius="xl" role="alert" tone="danger">{error}
      {mode === 'create' ? join : null}
    </Notice> : null}
    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
      {!managedEmailSource ? <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
        <Switch checked={form.enabled} label={form.enabled ? t('editor.disableTrigger') : t('editor.enableTrigger')}
          onChange={next => setForm(current => ({ ...current, enabled: next }))} />
        {t('editor.enabled')}
      </label> : null}
      {mode === 'edit' && autosave ? <div className="ml-auto flex items-center gap-3">
        <SaveStatus error={autosave.state === 'failed' ? error : null} onRetry={autosave.retry}
          state={autosave.held ? 'idle' : autosave.state} />
        <button className="admin-button admin-button-secondary" onClick={onCancel} type="button">
          {commonText('close')}
        </button>
      </div> : <div className="ml-auto flex gap-2">
        <button className="admin-button admin-button-secondary" disabled={submitting} onClick={onCancel} type="button">
          {t('editor.cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={submitting || saveBlocked || incomplete}
          type="submit">
          {submitting ? t('editor.creating') : t('editor.createTrigger')}
        </button>
      </div>}
    </div>
    {mode === 'edit' ? join : null}
  </>
}
