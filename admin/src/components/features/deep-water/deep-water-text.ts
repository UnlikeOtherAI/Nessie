import i18n from '../../../i18n/i18n'
import enGB from '../../../i18n/locales/en-GB/deepWater.json'

/** Localised DeepWater presentation copy for pure helpers outside React. */
export const deepWaterText = (
  key: string,
  values: Record<string, string | number> = {},
): string => {
  if (i18n.isInitialized) return i18n.t(key, { ns: 'deepWater', ...values })
  const template = key.split('.').reduce<unknown>(
    (value, segment) => value && typeof value === 'object'
      ? (value as Record<string, unknown>)[segment]
      : undefined,
    enGB,
  )
  if (typeof template !== 'string') return key
  return Object.entries(values).reduce(
    (copy, [name, value]) => copy.replaceAll(`{{${name}}}`, String(value)),
    template,
  )
}
