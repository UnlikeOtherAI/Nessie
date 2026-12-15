import type { WebsiteChatLocalization, WebsiteChatTexts } from './website-chat-localization.js'

/** Plain-text slots shared by the editor, the widget and website translation adapters. */
export const WEBSITE_CHAT_TEXT_KEYS = [
  'label', 'title', 'welcome', 'consentText',
  'placeholder', 'send', 'startChatting', 'closeChat', 'name', 'email', 'optional', 'readThem',
  'statusAgent', 'statusPeople', 'statusPerson', 'statusLeaveMessage', 'poweredBy', 'sendFailed',
  'retry', 'closed', 'startNew', 'replyByEmail', 'handedOver', 'joined', 'typing', 'newMessage',
  'nameRequired', 'emailRequired', 'emailInvalid', 'consentRequired', 'consentChanged',
] as const
export type WebsiteChatTextKey = typeof WEBSITE_CHAT_TEXT_KEYS[number]

export const canonicalChatLocale = (value: string): string | null => {
  try { return Intl.getCanonicalLocales(value.trim())[0] ?? null } catch { return null }
}

/** Region-specific text overrides the base language, then the configured fallback. */
export const websiteChatLocaleTexts = (
  settings: WebsiteChatLocalization | undefined, locale: string,
): WebsiteChatTexts => {
  const tables = settings?.translations ?? {}
  const language = canonicalChatLocale(locale) ?? 'en-GB'
  const fallback = settings?.fallbackLanguage ?? 'en-GB'
  return { ...tables[fallback.split('-')[0]!], ...tables[fallback],
    ...tables[language.split('-')[0]!], ...tables[language] }
}
