import { useCallback, useEffect, useImperativeHandle, useRef, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocalization } from '../../../providers/LocalizationProvider'
import { LanguageSelect } from '../../shared/LanguageSelect'
import { FormActions } from '../../shared/FormActions'
import { FormField } from '../../shared/FormField'
import { readTeamContentContext } from '../../../lib/team-content-context'
import { draftKey, useDraft } from '../../../navigation/useDraft'
import { isLanguage } from '../../../i18n/languages'

export type FinanceLanguageSettingsHandle = { discard: () => void }

/** Only the edit is local. Save uses Nessie's existing language authority. */
export const FinanceLanguageSettings = ({ onReturn, editorRef, formId, hideActions = false }: {
  onReturn: () => void; editorRef: Ref<FinanceLanguageSettingsHandle>
  formId?: string; hideActions?: boolean
}) => {
  const { language, setLanguage } = useLocalization()
  const { draft, setDraft, clear, readDraft } = useDraft(draftKey('finance-language', 'interface'), {
    initial: language, revive: value => isLanguage(value) ? value : null,
  })
  const { t } = useTranslation('finance')
  const { t: common } = useTranslation('common')
  const { t: account } = useTranslation('accountMenu')
  const context = readTeamContentContext()
  const discard = useCallback(() => clear(language), [clear, language])
  useImperativeHandle(editorRef, () => ({ discard }), [discard])
  const previousLanguage = useRef(language)
  useEffect(() => {
    if (previousLanguage.current !== language) {
      previousLanguage.current = language
      clear(language)
    }
  }, [clear, language])
  useEffect(() => {
    context.signal.addEventListener('abort', discard, { once: true })
    return () => context.signal.removeEventListener('abort', discard)
  }, [context.signal, discard])
  return <form id={formId} className="grid max-w-lg gap-4" onSubmit={event => {
    event.preventDefault()
    if (context.signal.aborted) return
    const next = readDraft()
    clear(next)
    setLanguage(next)
    onReturn()
  }}>
    <FormField label={account('language')} help={t('languageHelp')}>
      <LanguageSelect value={draft} onChange={setDraft} size="default" className="" />
    </FormField>
    {hideActions ? null : <FormActions>
      <button type="button" className="admin-button admin-button-secondary"
        onClick={() => { discard(); onReturn() }}>{common('cancel')}</button>
      <button type="submit" className="admin-button admin-button-primary">{common('save')}</button>
    </FormActions>}
  </form>
}
