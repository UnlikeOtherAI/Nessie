import { initReactI18next } from 'react-i18next'
import i18n, { catalogBackend, localizationOptions } from '../../src/i18n/i18n'

/** The runner reads British copy. Keep the browser's own locale and saved preference untouched. */
export const loadEnglishCatalogues = () =>
  i18n.use(catalogBackend).use(initReactI18next).init(localizationOptions('en-GB'))
