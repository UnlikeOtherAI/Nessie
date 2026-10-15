import { useEffect, useState } from 'react'
import type { CommsContactDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useUpdateContactLanguagePolicy } from '../../../../facades/comms/translation'
import { Select } from '../../../shared/FormControls'
import { LanguagePicker, languageName } from '../LanguagePicker'

type Contact = Extract<CommsContactDetail, { status: 'ready' }>['contact']

export const ContactLanguagePolicySection = ({ contact, standing }: {
  contact: Contact
  standing?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const update = useUpdateContactLanguagePolicy(contact.id)
  const [languages, setLanguages] = useState(contact.languagePolicy.languages)
  const [preferred, setPreferred] = useState(contact.languagePolicy.preferredLanguage ?? '')
  const [handling, setHandling] = useState(contact.languagePolicy.handling)
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle')
  useEffect(() => {
    setLanguages(contact.languagePolicy.languages)
    setPreferred(contact.languagePolicy.preferredLanguage ?? '')
    setHandling(contact.languagePolicy.handling)
  }, [contact.languagePolicy])
  const changeLanguages = (next: string[]) => {
    setLanguages(next)
    if (preferred && !next.includes(preferred)) setPreferred('')
    setStatus('idle')
  }
  const save = async () => {
    setStatus('idle')
    try {
      await update.mutateAsync({
        languages,
        preferredLanguage: preferred || null,
        handling,
        revision: contact.languagePolicy.revision,
      })
      setStatus('saved')
    } catch {
      setStatus('error')
    }
  }
  return (
    <div className="grid max-w-2xl gap-5">
      <p className="text-sm text-[color:var(--tx2)]">{t('translation.clientLanguagesDescription')}</p>
      <LanguagePicker disabled={!contact.canAct} label={t('translation.clientLanguages')}
        onChange={changeLanguages} value={languages} />
      <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
        {t('translation.preferredClientLanguage')}
        <Select disabled={!contact.canAct || languages.length === 0}
          onChange={(event) => { setPreferred(event.target.value); setStatus('idle') }} value={preferred}>
          <option value="">{t('translation.noPreference')}</option>
          {languages.map((language) => (
            <option key={language} value={language}>{languageName(language, i18n.language)}</option>
          ))}
        </Select>
      </label>
      <fieldset className="grid gap-3" disabled={!contact.canAct}>
        <legend className="mb-1 text-sm font-medium text-[color:var(--tx)]">{t('translation.handling')}</legend>
        <label className="flex items-start gap-3 text-sm">
          <input checked={handling === 'translation_allowed'} className="mt-1" name="language-handling"
            onChange={() => { setHandling('translation_allowed'); setStatus('idle') }} type="radio" />
          <span><strong className="block font-medium">{t('translation.translationAllowed')}</strong>
            <span className="text-[color:var(--tx2)]">{t('translation.translationAllowedDescription')}</span></span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <input checked={handling === 'shared_language_required'} className="mt-1" name="language-handling"
            onChange={() => { setHandling('shared_language_required'); setStatus('idle') }} type="radio" />
          <span><strong className="block font-medium">{t('translation.sharedLanguageRequired')}</strong>
            <span className="text-[color:var(--tx2)]">{t('translation.sharedLanguageRequiredDescription')}</span></span>
        </label>
      </fieldset>
      <div className="flex items-center gap-3">
        <button className="admin-button admin-button-primary" disabled={!contact.canAct || update.isPending}
          onClick={() => void save()} title={standing} type="button">
          {update.isPending ? t('translation.saving') : t('translation.saveClientLanguages')}
        </button>
        {status === 'saved' ? <span className="text-sm text-[color:var(--success-text)]">{t('translation.saved')}</span> : null}
        {status === 'error' ? <span className="text-sm text-[color:var(--danger-text)]" role="alert">
          {t('translation.saveFailed')}
        </span> : null}
      </div>
    </div>
  )
}
