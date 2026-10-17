import type { WebsiteChatPublicConfig } from '@nessie/schemas'
import { pickLanguage, WORDS, type Words, type WordsLanguage } from '../words.js'

/** What every render file reads: the document, the config, and the words in the chosen language. */
export type RenderContext = {
  doc: Document
  config: WebsiteChatPublicConfig
  words: Words
  language: WordsLanguage
}

export const createContext = (
  doc: Document,
  config: WebsiteChatPublicConfig,
  languageOverride: string | undefined,
): RenderContext => {
  const language = pickLanguage(config.appearance.language, languageOverride, navigator.languages)
  return { doc, config, words: WORDS[language], language }
}

/** The name the welcome and the typing dots are shown under: the agent's, else the team's. */
export const responderName = (config: WebsiteChatPublicConfig): string =>
  config.responder.agent?.name ?? config.responder.teamName ?? config.appearance.title

export const initialOf = (name: string): string => {
  const first = name.trim().charAt(0)
  return first ? first.toLocaleUpperCase() : '?'
}
