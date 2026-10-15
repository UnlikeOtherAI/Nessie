import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LanguagePicker, languageName } from '../../components/features/comms/LanguagePicker'
import { Notice } from '../../components/primitives/Notice'
import { PageBody, Section } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { Select } from '../../components/shared/FormControls'
import { useUpdatePreferences } from '../../facades/auth/hooks'
import {
  useCommsTranslationSettings,
  useUpdateCommsTranslationSettings,
} from '../../facades/comms/translation'
import { useAuthSession } from '../../providers/AuthSessionProvider'

const pairValue = (provider: string, model: string): string => JSON.stringify([provider, model])

export const CommsTranslationSettingsPage = () => {
  const { t, i18n } = useTranslation('comms')
  const { me } = useAuthSession()
  const settings = useCommsTranslationSettings()
  const updateSettings = useUpdateCommsTranslationSettings()
  const updatePreferences = useUpdatePreferences()
  const preferences = me?.user.preferences
  const [languages, setLanguages] = useState<string[]>([])
  const [targetLanguage, setTargetLanguage] = useState('en')
  const [mode, setMode] = useState<'off' | 'on_request' | 'automatic'>('on_request')
  const [enabled, setEnabled] = useState(false)
  const [pair, setPair] = useState('')
  const [operatorSaved, setOperatorSaved] = useState(false)
  const [teamSaved, setTeamSaved] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setLanguages(preferences?.clientsSpokenLanguages ?? [])
    setTargetLanguage(preferences?.clientsTranslationLanguage ?? preferences?.language ?? 'en')
    setMode(preferences?.clientsTranslationMode ?? 'on_request')
  }, [preferences])
  useEffect(() => {
    if (!settings.data) return
    setEnabled(settings.data.enabled)
    setPair(settings.data.provider && settings.data.model
      ? pairValue(settings.data.provider, settings.data.model) : '')
  }, [settings.data])

  const targetChoices = useMemo(() => [...new Set([...languages, targetLanguage])]
    .filter(Boolean)
    .sort((left, right) => languageName(left, i18n.language)
      .localeCompare(languageName(right, i18n.language), i18n.language)), [i18n.language, languages, targetLanguage])

  const saveOperator = async () => {
    setError('')
    setOperatorSaved(false)
    try {
      await updatePreferences.mutateAsync({
        clientsSpokenLanguages: languages,
        clientsTranslationLanguage: targetLanguage,
        clientsTranslationMode: mode,
      })
      setOperatorSaved(true)
    } catch {
      setError(t('translation.saveFailed'))
    }
  }
  const saveTeam = async () => {
    if (!settings.data?.canManage) return
    setError('')
    setTeamSaved(false)
    try {
      const [provider, model] = pair ? JSON.parse(pair) as [string, string] : [null, null]
      await updateSettings.mutateAsync({
        enabled,
        provider,
        model,
        expectedRevision: settings.data.revision,
      })
      setTeamSaved(true)
    } catch {
      setError(t('translation.saveFailed'))
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('translation.settingsTitle')} />
      <PageBody>
        {error ? <Notice role="alert" tone="danger">{error}</Notice> : null}
        <Section title={t('translation.yourLanguages')}>
          <div className="grid max-w-2xl gap-5">
            <p className="text-sm text-[color:var(--tx2)]">{t('translation.yourLanguagesDescription')}</p>
            <LanguagePicker label={t('translation.spokenLanguages')} onChange={setLanguages} value={languages} />
            <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
              {t('translation.readMessagesIn')}
              <Select onChange={(event) => setTargetLanguage(event.target.value)} value={targetLanguage}>
                {targetChoices.map((language) => (
                  <option key={language} value={language}>{languageName(language, i18n.language)}</option>
                ))}
              </Select>
            </label>
            <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
              {t('translation.defaultMode')}
              <Select onChange={(event) => setMode(event.target.value as typeof mode)} value={mode}>
                <option value="off">{t('translation.modeOff')}</option>
                <option value="on_request">{t('translation.modeOnRequest')}</option>
                <option value="automatic">{t('translation.modeAutomatic')}</option>
              </Select>
            </label>
            <div className="flex items-center gap-3">
              <button className="admin-button admin-button-primary" disabled={updatePreferences.isPending}
                onClick={() => void saveOperator()} type="button">
                {updatePreferences.isPending ? t('translation.saving') : t('translation.saveMySettings')}
              </button>
              {operatorSaved ? <span className="text-sm text-[color:var(--success-text)]">{t('translation.saved')}</span> : null}
            </div>
          </div>
        </Section>
        <Section title={t('translation.teamTranslation')}>
          <QueryState errorLabel={t('translation.loadFailed')} loadingLabel={t('translation.loading')} query={settings}>
            {() => settings.data ? (
              <div className="grid max-w-2xl gap-5">
                <p className="text-sm text-[color:var(--tx2)]">{t('translation.teamTranslationDescription')}</p>
                <label className="flex min-h-11 items-center gap-3 text-sm font-medium text-[color:var(--tx)]">
                  <input checked={enabled} disabled={!settings.data.canManage}
                    onChange={(event) => setEnabled(event.target.checked)} type="checkbox" />
                  {t('translation.enableForTeam')}
                </label>
                {settings.data.canManage ? (
                  <label className="grid gap-2 text-sm font-medium text-[color:var(--tx)]">
                    {t('translation.model')}
                    <Select onChange={(event) => setPair(event.target.value)} value={pair}>
                      <option value="">{t('translation.chooseModel')}</option>
                      {settings.data.availableModels.map((option) => (
                        <option key={pairValue(option.provider, option.model)}
                          value={pairValue(option.provider, option.model)}>
                          {option.displayName} · {option.providerDisplayName}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : (
                  <div className="grid gap-2 text-sm">
                    <span className="font-medium text-[color:var(--tx)]">{t('translation.model')}</span>
                    <span className="text-[color:var(--tx2)]">
                      {settings.data.model && settings.data.provider
                        ? `${settings.data.model} · ${settings.data.provider}`
                        : t('translation.chooseModel')}
                    </span>
                  </div>
                )}
                {!settings.data.canManage ? <Notice tone="neutral">{t('translation.adminOnly')}</Notice> : null}
                {settings.data.canManage ? (
                  <div className="flex items-center gap-3">
                    <button className="admin-button admin-button-primary"
                      disabled={updateSettings.isPending || (enabled && !pair)} onClick={() => void saveTeam()} type="button">
                      {updateSettings.isPending ? t('translation.saving') : t('translation.saveTeamSettings')}
                    </button>
                    {teamSaved ? <span className="text-sm text-[color:var(--success-text)]">{t('translation.saved')}</span> : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </QueryState>
        </Section>
      </PageBody>
    </div>
  )
}

export default CommsTranslationSettingsPage
