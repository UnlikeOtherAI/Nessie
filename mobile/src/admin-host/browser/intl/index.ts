import { HostLocale, timeZones } from './locale'
import { installNumberParts } from './number-parts'
import { HostPluralRules } from './plural'
import { installWholeNumbers } from './whole-numbers'
import { HostDisplayNames, HostListFormat, HostRelativeTimeFormat } from './words'

/**
 * Adds what Hermes leaves out of `Intl`, for the languages Nessie speaks. i18next needs the plural rules on
 * the global object. An engine that has its own keeps it. `data.json` comes from
 * scripts/generate-admin-intl.mjs.
 */
export const installIntl = (): void => {
  const missing = {
    PluralRules: HostPluralRules,
    ListFormat: HostListFormat,
    RelativeTimeFormat: HostRelativeTimeFormat,
    DisplayNames: HostDisplayNames,
    Locale: HostLocale,
    supportedValuesOf: (key: string): string[] => {
      if (key !== 'timeZone') throw new RangeError(`Intl.supportedValuesOf has no ${key} values in this app`)
      return [...timeZones]
    },
  }
  for (const [name, value] of Object.entries(missing)) {
    if (name in Intl) continue
    Object.defineProperty(Intl, name, { configurable: true, writable: true, value })
  }
  installWholeNumbers()
  installNumberParts()
}
