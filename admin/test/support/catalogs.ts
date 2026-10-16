// Catalog assertions may inspect every language; the product loads one at a time.
import enGB from '../../src/i18n/locales/en-GB/catalog'
import enUS from '../../src/i18n/locales/en-US/catalog'
import cs from '../../src/i18n/locales/cs/catalog'
import de from '../../src/i18n/locales/de/catalog'
import fr from '../../src/i18n/locales/fr/catalog'
import it from '../../src/i18n/locales/it/catalog'
import es from '../../src/i18n/locales/es/catalog'

export const catalogs = { 'en-GB': enGB, 'en-US': enUS, cs, de, fr, it, es }
