import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Notice } from '../../primitives/Notice'
import { Switch } from '../../primitives/Switch'
import { fieldLabelClass, type TriggerFormState } from './trigger-config'

/** Metadata and the save act of the shared builder; derived sources own their state elsewhere. */
export const TriggerEditorFooter = ({ form, setForm, error, submitting, mode,
  managedEmailSource, saveBlocked, joinChannelId, onCancel }: {
  form: TriggerFormState; setForm: Dispatch<SetStateAction<TriggerFormState>>; error: string | null
  submitting: boolean; mode: 'edit' | 'create'; managedEmailSource: boolean; onCancel: () => void
  saveBlocked?: boolean
  joinChannelId?: string | null
}) => {
  const { t } = useTranslation('triggers')
  const joinLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => { if (joinChannelId) joinLink.current?.focus() }, [joinChannelId])
  return <>
    {!managedEmailSource ? <div className="grid gap-1.5">
      <label className={fieldLabelClass} htmlFor="trigger-description">
        {t('editor.description')} <span className="normal-case tracking-normal opacity-70">{t('editor.optional')}</span>
      </label>
      <textarea className="admin-input min-h-20" id="trigger-description" value={form.description}
        onChange={event => setForm(current => ({ ...current, description: event.target.value }))}
        placeholder={t('editor.notesPlaceholder')} />
    </div> : null}
    {error ? <Notice padding="lg" radius="xl" role="alert" tone="danger">{error}
      {joinChannelId ? <Link ref={joinLink} data-testid="email-join-channel" className="admin-link mt-2 block"
        to={'/channels/' + joinChannelId}>
        {t('emailReceived.openChannelToJoin')}
      </Link> : null}
    </Notice> : null}
    <div className="flex items-center justify-between gap-3 pt-1">
      {!managedEmailSource ? <label className="flex items-center gap-2 text-sm text-[color:var(--tx2)]">
        <Switch checked={form.enabled} label={form.enabled ? t('editor.disableTrigger') : t('editor.enableTrigger')}
          onChange={next => setForm(current => ({ ...current, enabled: next }))} />
        {t('editor.enabled')}
      </label> : null}
      <div className="ml-auto flex gap-2">
        <button className="admin-button admin-button-secondary" disabled={submitting} onClick={onCancel} type="button">
          {t('editor.cancel')}
        </button>
        <button className="admin-button admin-button-primary" disabled={submitting || saveBlocked} type="submit">
          {submitting ? t(mode === 'edit' ? 'editor.saving' : 'editor.creating')
            : t(mode === 'edit' ? 'editor.saveChanges' : 'editor.createTrigger')}
        </button>
      </div>
    </div>
  </>
}
