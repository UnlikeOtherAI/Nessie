import { canonicalChatLocale, WEBSITE_CHAT_TEXT_KEYS, websiteChatLocaleTexts } from '@nessie/schemas/website-chat-locales'
import type { WebsiteChatPublicConfig, WebsiteChatTextKey, WebsiteChatTexts } from '@nessie/schemas'
import { pickLanguage, WORDS, type Words } from './words.js'

/** A website owns this adapter; Nessie never searches its globals or imports its i18n library. */
export type WebsiteChatI18n = {
  locale?: string
  /** Return undefined for an unavailable key. Results are plain text, never HTML. */
  translate?: (key: string, locale: string, values?: { name: string }) => string | undefined
}

export const websiteChatLocale = (
  config: WebsiteChatPublicConfig, override: string | undefined, pageLanguage: string,
  browserLanguages: readonly string[], adapter?: WebsiteChatI18n,
): string => {
  const candidates = [override, config.appearance.language === 'auto' ? undefined : config.appearance.language,
    adapter?.locale,
    pageLanguage, ...browserLanguages, config.appearance.localization?.fallbackLanguage, 'en-GB']
  for (const candidate of candidates) {
    const locale = candidate ? canonicalChatLocale(candidate) : null
    if (locale) return locale
  }
  return 'en-GB'
}

export const websiteChatDefaultTexts = (config: WebsiteChatPublicConfig, locale: string): WebsiteChatTexts => {
  const words = WORDS[pickLanguage('auto', locale, [config.appearance.localization?.fallbackLanguage ?? 'en-GB'])]
  const defaults = Object.fromEntries(WEBSITE_CHAT_TEXT_KEYS.filter((slot) => slot in words)
    .map((slot) => [slot, words[slot as keyof Words]]))
  return { ...defaults, label: config.appearance.label, title: config.appearance.title,
    welcome: config.appearance.welcome, consentText: config.intake.consent.text }
}

export const localizeWebsiteChat = (
  config: WebsiteChatPublicConfig, locale: string, adapter?: WebsiteChatI18n,
): { config: WebsiteChatPublicConfig; words: Words } => {
  const settings = config.appearance.localization
  const texts = { ...websiteChatDefaultTexts(config, locale), ...websiteChatLocaleTexts(settings, locale) }
  if (settings?.mode === 'website' && adapter?.translate) {
    for (const slot of WEBSITE_CHAT_TEXT_KEYS) {
      const key = settings.keys[slot]
      if (!key) continue
      try {
        const value = adapter.translate(key, locale, slot === 'joined' ? { name: '{name}' } : undefined)
        const max = slot === 'label' ? 40 : slot === 'title' ? 60 : 300
        if (typeof value === 'string' && value.trim() && value !== key && value.length <= max) {
          texts[slot] = value.trim()
        }
      } catch {
        // A website's missing/unready catalogue must not disable chat; retain the configured text.
      }
    }
  }
  const words = { ...WORDS[pickLanguage('auto', locale, [config.appearance.localization?.fallbackLanguage ?? 'en-GB'])] }
  for (const slot of Object.keys(words) as (keyof Words)[]) {
    if (slot !== 'aiDisclosure') words[slot] = texts[slot as WebsiteChatTextKey] ?? words[slot]
  }
  return {
    words,
    config: { ...config,
      appearance: { ...config.appearance, label: texts.label!, title: texts.title!, welcome: texts.welcome! },
      intake: { ...config.intake, consent: { ...config.intake.consent, text: texts.consentText! } },
    },
  }
}
