import localeUrls from 'virtual:nessie-locale-urls'
import type { Language } from './languages'

export const resolveLocaleCatalogUrl = (language: Language): string | null =>
  (localeUrls as Partial<Record<Language, string>>)[language] ?? null

export const loadNodeLocaleCatalog: ((language: Language) => Promise<unknown>) | null = null
