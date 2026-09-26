import i18n from './i18n'
import enGBApps from './locales/en-GB/apps.json'

const sourceText = (key: string): string | undefined => {
  const value = key.split('.').reduce<unknown>((current, part) =>
    typeof current === 'object' && current !== null
      ? (current as Record<string, unknown>)[part]
      : undefined, enGBApps)
  return typeof value === 'string' ? value : undefined
}


export const appText = (
  key: string,
  options?: Record<string, string | number>,
): string => {
  if (!i18n.isInitialized) {
    const plural = typeof options?.count === 'number'
      ? `${key}_${options.count === 1 ? 'one' : 'other'}`
      : key
    let fallback = sourceText(plural) ?? sourceText(key) ?? key
    for (const [name, value] of Object.entries(options ?? {})) {
      fallback = fallback.replaceAll(`{{${name}}}`, String(value))
    }
    return fallback
  }
  return i18n.t(key, { ns: 'apps', defaultValue: sourceText(key), ...options })
}
