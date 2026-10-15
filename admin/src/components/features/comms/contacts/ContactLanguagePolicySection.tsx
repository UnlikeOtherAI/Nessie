import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import type { CommsContactDetail, CommsContactLanguagePolicy } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useUpdateContactLanguagePolicy } from '../../../../facades/comms/translation'
import { commsContactKeys } from '../../../../facades/comms-contacts/keys'
import { Select } from '../../../shared/FormControls'
import { LanguagePicker, languageName } from '../LanguagePicker'

type Contact = Extract<CommsContactDetail, { status: 'ready' }>['contact']
const samePolicy = (a: CommsContactLanguagePolicy, b: CommsContactLanguagePolicy) =>
  a.handling === b.handling && a.preferredLanguage === b.preferredLanguage
  && a.languages.length === b.languages.length && a.languages.every((language, index) =>
    language === b.languages[index])

export const ContactLanguagePolicySection = ({ contact, standing }: {
  contact: Contact
  standing?: string
}) => {
  const { t, i18n } = useTranslation('comms')
  const update = useUpdateContactLanguagePolicy(contact.id)
  const cache = useQueryClient()
  const live = contact.languagePolicy
  const [base, setBase] = useState(live)
  const [draft, setDraft] = useState(live)
  const [status, setStatus] = useState<'idle' | 'saved' | 'error'>('idle')
  const [permissionChanged, setPermissionChanged] = useState(false)
  const changedElsewhere = live.revision !== base.revision
  useEffect(() => {
    if (live.revision === base.revision || !samePolicy(draft, base)) return
    setBase(live)
    setDraft(live)
    setStatus('idle')
  }, [base, draft, live])
  const changeLanguages = (next: string[]) => {
    setDraft((current) => ({ ...current, languages: next,
      preferredLanguage: current.preferredLanguage && next.includes(current.preferredLanguage)
        ? current.preferredLanguage : null }))
    setStatus('idle')
  }
  const save = async () => {
    if (changedElsewhere || !contact.canAct) return
    setStatus('idle')
    try {
      const saved = await update.mutateAsync({ ...draft, revision: base.revision })
      setBase(saved)
      setDraft(saved)
      setPermissionChanged(false)
      setStatus('saved')
    } catch (error) {
      if (error instanceof ApiClientError && error.status === 409) {
        await cache.invalidateQueries({ queryKey: commsContactKeys.detail(contact.id) })
      }
      setPermissionChanged(error instanceof ApiClientError && error.status === 403)
      setStatus('error')
    }
  }
  return (
    <div className="grid max-w-2xl gap-5">
      <p className="text-sm text-[color:var(--tx2)]">{t('translation.clientLanguagesDescription')}</p>
      <LanguagePicker disabled={!contact.canAct} label={t('translation.clientLanguages')}
        onChange={changeLanguages} value={draft.languages} />
      <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
        {t('translation.preferredClientLanguage')}
        <Select disabled={!contact.canAct || draft.languages.length === 0}
          onChange={(event) => { setDraft((current) => ({ ...current,
            preferredLanguage: event.target.value || null })); setStatus('idle') }}
          value={draft.preferredLanguage ?? ''}>
          <option value="">{t('translation.noPreference')}</option>
          {draft.languages.map((language) => (
            <option key={language} value={language}>{languageName(language, i18n.language)}</option>
          ))}
        </Select>
      </label>
      <fieldset className="grid gap-3" disabled={!contact.canAct}>
        <legend className="mb-1 text-sm font-medium text-[color:var(--tx)]">{t('translation.handling')}</legend>
        <label className="flex items-start gap-3 text-sm">
          <input checked={draft.handling === 'translation_allowed'} className="mt-1" name="language-handling"
            onChange={() => { setDraft((current) => ({ ...current, handling: 'translation_allowed' }));
              setStatus('idle') }} type="radio" />
          <span><strong className="block font-medium">{t('translation.translationAllowed')}</strong>
            <span className="text-[color:var(--tx2)]">{t('translation.translationAllowedDescription')}</span></span>
        </label>
        <label className="flex items-start gap-3 text-sm">
          <input checked={draft.handling === 'shared_language_required'} className="mt-1" name="language-handling"
            onChange={() => { setDraft((current) => ({ ...current, handling: 'shared_language_required' }));
              setStatus('idle') }} type="radio" />
          <span><strong className="block font-medium">{t('translation.sharedLanguageRequired')}</strong>
            <span className="text-[color:var(--tx2)]">{t('translation.sharedLanguageRequiredDescription')}</span></span>
        </label>
      </fieldset>
      {changedElsewhere ? (
        <div className="grid gap-2 rounded-lg border border-[color:var(--sep)] p-3" role="status">
          <p className="text-sm text-[color:var(--tx)]">{t('translation.clientPolicyChanged')}</p>
          <p className="text-xs text-[color:var(--tx2)]">
            {t('translation.currentClientPolicy', { languages: live.languages.map((language) =>
              languageName(language, i18n.language)).join(', ') || t('translation.noLanguages'),
            handling: t(live.handling === 'shared_language_required'
              ? 'translation.sharedLanguageRequired' : 'translation.translationAllowed') })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => {
              setBase(live); setDraft(live); setStatus('idle')
            }} type="button">{t('translation.useCurrentPolicy')}</button>
            <button className="admin-button admin-button-secondary admin-button-compact" onClick={() => {
              setBase(live); setStatus('idle')
            }} type="button">{t('translation.keepPolicyEdits')}</button>
          </div>
        </div>
      ) : null}
      <div className="flex items-center gap-3">
        <button className="admin-button admin-button-primary"
          disabled={!contact.canAct || changedElsewhere || update.isPending}
          onClick={() => void save()} title={standing} type="button">
          {update.isPending ? t('translation.saving') : t('translation.saveClientLanguages')}
        </button>
        {status === 'saved' ? <span className="text-sm text-[color:var(--success-text)]">{t('translation.saved')}</span> : null}
        {status === 'error' ? <span className="text-sm text-[color:var(--danger-text)]" role="alert">
          {t(permissionChanged ? 'translation.clientPolicyPermissionChanged' : 'translation.clientPolicySaveFailed')}
        </span> : null}
      </div>
    </div>
  )
}
