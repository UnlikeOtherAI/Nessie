import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UserPreferences } from '@nessie/schemas'

import { LanguagePicker, languageName } from '../../components/features/comms/LanguagePicker'
import { CommsTeamTranslationGroup } from '../../components/features/comms/CommsTeamTranslationGroup'
import { PageBody } from '../../components/shared/PageBody'
import { QueryState } from '../../components/shared/QueryState'
import { SaveStatus } from '../../components/shared/SaveStatus'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { Select } from '../../components/shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../components/shared/SettingsRows'
import { useUpdatePreferences } from '../../facades/auth/hooks'
import { useAutosave } from '../../hooks/useAutosave'
import { useCommsTranslationSettings } from '../../facades/comms/translation'
import { useAuthSession } from '../../providers/AuthSessionProvider'

type Mode = NonNullable<UserPreferences['clientsTranslationMode']>
type Mine = { languages: string[]; targetLanguage: string; mode: Mode }

const mineFrom = (preferences: UserPreferences | undefined): Mine => ({
  languages: preferences?.clientsSpokenLanguages ?? [],
  targetLanguage: preferences?.clientsTranslationLanguage ?? preferences?.language ?? 'en',
  mode: preferences?.clientsTranslationMode ?? 'on_request',
})

/**
 * Admin › Clients › Languages & translation
 * (docs/plans/2026-10-15-clients-ui-simplification.md §4): the languages the
 * operator speaks, the language customer messages are shown in and the
 * default for new conversations, then, for an admin, the team's switch and
 * model. Every control saves when it is changed.
 */
export const CommsTranslationSettingsPage = () => {
  const { t, i18n } = useTranslation('comms')
  const { me } = useAuthSession()
  const settings = useCommsTranslationSettings()
  const { mutateAsync } = useUpdatePreferences()
  const preferences = me?.user.preferences
  // What the person changed, shown until the account says the same. Writes
  // queue one behind another, and an earlier one landing must not draw a
  // later choice back.
  const [chosen, setChosen] = useState<Partial<Mine>>({})
  const refused = useRef<Partial<Mine> | null>(null)
  const autosave = useAutosave<Partial<Mine>>((next) => mutateAsync({
    ...(next.languages ? { clientsSpokenLanguages: next.languages } : {}),
    ...(next.targetLanguage ? { clientsTranslationLanguage: next.targetLanguage } : {}),
    ...(next.mode ? { clientsTranslationMode: next.mode } : {}),
  }), (next) => {
    refused.current = next
    setChosen({})
  })
  useEffect(() => {
    const stored = mineFrom(preferences)
    setChosen((current) => {
      const pending = Object.entries(current).filter(([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(stored[key as keyof Mine]))
      return pending.length === Object.keys(current).length ? current : Object.fromEntries(pending)
    })
  }, [preferences])
  const mine: Mine = { ...mineFrom(preferences), ...chosen }

  const change = (next: Partial<Mine>) => {
    setChosen((current) => ({ ...current, ...next }))
    autosave.save(next)
  }
  const targetChoices = [...new Set([...mine.languages, mine.targetLanguage])]
    .filter(Boolean)
    .sort((left, right) => languageName(left, i18n.language)
      .localeCompare(languageName(right, i18n.language), i18n.language))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('translation.settingsTitle')} />
      <PageBody>
        <SettingsGroup
          description={<SaveStatus onRetry={() => { if (refused.current) change(refused.current) }}
            state={autosave.state} />}
          title={t('translation.yourLanguages')}
        >
          <SettingsRow layout="stacked" title={t('translation.spokenLanguages')}>
            <LanguagePicker label={t('translation.spokenLanguages')}
              onChange={(languages) => change({ languages })} value={mine.languages} />
          </SettingsRow>
          <SettingsRow title={t('translation.readMessagesIn')}>
            <Select aria-label={t('translation.readMessagesIn')}
              onChange={(event) => change({ targetLanguage: event.target.value })} size="compact"
              value={mine.targetLanguage}>
              {targetChoices.map((language) => (
                <option key={language} value={language}>{languageName(language, i18n.language)}</option>
              ))}
            </Select>
          </SettingsRow>
          <SettingsRow title={t('translation.defaultMode')}>
            <Select aria-label={t('translation.defaultMode')}
              onChange={(event) => change({ mode: event.target.value as Mode })} size="compact" value={mine.mode}>
              <option value="off">{t('translation.modeOff')}</option>
              <option value="on_request">{t('translation.modeOnRequest')}</option>
              <option value="automatic">{t('translation.modeAutomatic')}</option>
            </Select>
          </SettingsRow>
        </SettingsGroup>
        <QueryState errorLabel={t('translation.loadFailed')} loadingLabel={t('translation.loading')} query={settings}>
          {() => settings.data?.canManage ? <CommsTeamTranslationGroup settings={settings.data} /> : null}
        </QueryState>
      </PageBody>
    </div>
  )
}

export default CommsTranslationSettingsPage
