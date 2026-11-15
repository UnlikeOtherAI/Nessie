import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  WEBSITE_CHAT_TEXT_KEYS, WebsiteChatLanguageSchema, WebsiteChatLocaleSchema, WebsiteChatLocalizationSchema,
  type WebsiteChatTextKey,
} from '@nessie/schemas'
import { websiteChatDefaultTexts } from '@nessie/website-chat'

import { TabBar } from '../../../primitives/TabBar'
import { CopyField } from '../../../shared/CopyField'
import { Disclosure } from '../../../shared/Disclosure'
import { Input, Select } from '../../../shared/FormControls'
import { SettingsRow } from '../../../shared/SettingsRows'
import { TextSetting } from './TextSetting'
import { websiteChatPreviewConfig } from './website-chat-snippet'
import type { WebsiteChatEditor } from './useWebsiteChatEditor'

const CONTENT: readonly WebsiteChatTextKey[] = ['label', 'title', 'welcome', 'consentText']
const LABELS = { label: 'look.label', title: 'look.panelTitle', welcome: 'look.welcome', consentText: 'intake.consentText' }

/** The site's i18n library stays with the site. The bridge accepts its plain-text results. */
const ADAPTER_EXAMPLE = `const adapter = {
  locale: i18next.resolvedLanguage || i18next.language,
  translate: (key, locale, values) => i18next.exists(key, { lng: locale })
    ? i18next.t(key, { lng: locale, ...values }) : undefined,
};
window.NessieChatI18n = adapter;
window.NessieChat?.setI18n(adapter);
i18next.on('languageChanged', (locale) => {
  window.NessieChatI18n = { ...adapter, locale };
  window.NessieChat?.setI18n(window.NessieChatI18n);
});`

export const WebsiteChatTranslations = ({ editor, language, onLanguageChange }: {
  editor: WebsiteChatEditor
  language: string
  onLanguageChange: (language: string) => void
}) => {
  const { t, i18n } = useTranslation('websiteChat')
  const [newLanguage, setNewLanguage] = useState('')
  const settings = editor.draft.appearance.localization ?? WebsiteChatLocalizationSchema.parse({})
  const save = (patch: Partial<typeof settings>) => editor.change('appearance', { localization: { ...settings, ...patch } })
  const languages = [...new Set([
    ...WebsiteChatLanguageSchema.options.filter((value) => value !== 'auto'),
    ...Object.keys(settings.translations), settings.fallbackLanguage, language,
  ])]
  const displayNames = new Intl.DisplayNames([i18n.resolvedLanguage ?? i18n.language], { type: 'language' })
  const languageName = (value: string) => displayNames.of(value) ?? value
  const config = websiteChatPreviewConfig(editor.draft, null)
  const defaults = websiteChatDefaultTexts(config, language)
  const labels = websiteChatDefaultTexts(config, i18n.resolvedLanguage ?? i18n.language)
  const website = settings.mode === 'website'
  const translated = settings.translations[language] ?? {}
  const addLanguage = () => {
    const parsed = WebsiteChatLocaleSchema.safeParse(newLanguage)
    if (!parsed.success) return
    save({ translations: { ...settings.translations, [parsed.data]: settings.translations[parsed.data] ?? {} } })
    onLanguageChange(parsed.data)
    setNewLanguage('')
  }
  const field = (slot: WebsiteChatTextKey) => {
    const label = slot in LABELS ? t(LABELS[slot as keyof typeof LABELS]) : labels[slot] ?? slot
    return (
      <SettingsRow key={slot} layout="stacked" title={label}>
        <TextSetting
          label={label}
          maxLength={website ? 200 : slot === 'label' ? 40 : slot === 'title' ? 60 : 300}
          multiline={!website && (slot === 'welcome' || slot === 'consentText')}
          onCommit={(value) => {
            const next = { ...(website ? settings.keys : translated) }
            if (value.trim()) next[slot] = value.trim()
            else delete next[slot]
            save(website ? { keys: next } : { translations: { ...settings.translations, [language]: next } })
          }}
          onFlush={editor.flush}
          placeholder={website ? t('translations.keyExample', { slot }) : defaults[slot]}
          rule=""
          validate={() => true}
          value={(website ? settings.keys : translated)[slot] ?? ''}
        />
      </SettingsRow>
    )
  }
  return (
    <Disclosure data-testid="website-chat-translations" label={t('translations.title')}>
      <div className="grid min-w-0 gap-4">
        <SettingsRow description={t('translations.modeHelp')} layout="stacked" title={t('translations.mode')}>
          <div className="grid w-full gap-2">
            <TabBar
              ariaLabel={t('translations.mode')}
              items={(['nessie', 'website'] as const).map((value) => ({ value, label: t(`translations.${value}`) }))}
              onChange={(mode) => save({ mode })}
              role="radiogroup"
              value={settings.mode}
            />
            <p className="mt-2 text-sm text-[color:var(--tx2)]">
              {t(website ? 'translations.websiteHelp' : 'translations.editHelp')}
            </p>
          </div>
        </SettingsRow>
        <SettingsRow description={t('look.languageHelp')} layout="stacked" title={t('look.language')}>
          <Select
            aria-label={t('look.language')}
            onChange={(event) => editor.change('appearance', { language: WebsiteChatLanguageSchema.parse(event.target.value) })}
            value={editor.draft.appearance.language}
          >
            {WebsiteChatLanguageSchema.options.map((value) => (
              <option key={value} value={value}>{value === 'auto' ? t('look.languageAuto') : t(`look.languages.${value}`)}</option>
            ))}
          </Select>
        </SettingsRow>
        <SettingsRow title={t('translations.fallback')}>
          <Select aria-label={t('translations.fallback')} onChange={(event) => save({ fallbackLanguage: event.target.value })}
            value={settings.fallbackLanguage}>
            {languages.map((value) => <option key={value} value={value}>{languageName(value)}</option>)}
          </Select>
        </SettingsRow>
        {website ? (
          <>
            <Disclosure label={t('translations.connect')}>
              <p className="mb-3 text-sm text-[color:var(--tx2)]">{t('translations.adapterHelp')}</p>
              <CopyField label={t('translations.example')} value={ADAPTER_EXAMPLE} />
            </Disclosure>
          </>
        ) : (
          <>
            <SettingsRow layout="stacked" title={t('translations.editLanguage')}>
              <Select aria-label={t('translations.editLanguage')} onChange={(event) => onLanguageChange(event.target.value)}
                value={language}>
                {languages.map((value) => <option key={value} value={value}>{languageName(value)}</option>)}
              </Select>
            </SettingsRow>
            <SettingsRow layout="stacked" title={t('translations.languageTag')}>
              <div className="flex flex-wrap items-center gap-2">
              <Input aria-label={t('translations.languageTag')} className="!w-40" maxLength={64}
                onChange={(event) => setNewLanguage(event.target.value)} placeholder={t('translations.languageExample')} value={newLanguage} />
              <button className="admin-button admin-button-secondary" disabled={!WebsiteChatLocaleSchema.safeParse(newLanguage).success
                || Object.keys(settings.translations).length >= 30} onClick={addLanguage} type="button">
                {t('translations.addLanguage')}
              </button>
              </div>
            </SettingsRow>
          </>
        )}
        <div className="settings-group-rows">{CONTENT.map(field)}</div>
        <Disclosure label={t('translations.controls')}>
          <p className="text-sm text-[color:var(--tx2)]">{t('translations.placeholderHelp')}</p>
          <div className="settings-group-rows">{WEBSITE_CHAT_TEXT_KEYS.filter((slot) => !CONTENT.includes(slot)).map(field)}</div>
        </Disclosure>
        <p className="text-xs text-[color:var(--tx3)]">{t('translations.disclosure')}</p>
      </div>
    </Disclosure>
  )
}
