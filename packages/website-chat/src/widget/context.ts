import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import type { Words } from '../words.js'
import { localizeWebsiteChat, websiteChatLocale, type WebsiteChatI18n } from '../localization.js'

/** What every render file reads: the document, the config, and the words in the chosen language. */
export type RenderContext = {
  doc: Document
  config: WebsiteChatPublicConfig
  words: Words
  language: string
}

export const createContext = (
  doc: Document,
  config: WebsiteChatPublicConfig,
  languageOverride: string | undefined,
  adapter?: WebsiteChatI18n,
): RenderContext => {
  const language = websiteChatLocale(config, languageOverride, doc.documentElement.lang, navigator.languages, adapter)
  return { doc, ...localizeWebsiteChat(config, language, adapter), language }
}

/** The name the welcome and the typing dots are shown under: the agent's, else the team's. */
export const responderName = (config: WebsiteChatPublicConfig): string =>
  config.responder.agent?.name ?? config.responder.displayName

export const initialOf = (name: string): string => {
  const first = name.trim().charAt(0)
  return first ? first.toLocaleUpperCase() : '?'
}
