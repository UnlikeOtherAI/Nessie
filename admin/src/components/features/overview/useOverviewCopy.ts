import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import type { OverviewCopy } from './overview-rows'

export const useOverviewCopy = () => {
  const { i18n, t } = useTranslation('dashboards')
  const text = useCallback((copy: OverviewCopy): string => {
    if ('text' in copy) return copy.text
    const numbers = Object.fromEntries(Object.entries(copy.values ?? {})
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number'))
    return t(copy.key, {
      ...copy.values,
      ...Object.fromEntries(Object.entries(numbers)
        .map(([key, value]) => [`${key}Label`, new Intl.NumberFormat(
          i18n.resolvedLanguage ?? i18n.language,
        ).format(value)])),
    })
  }, [i18n.language, i18n.resolvedLanguage, t])
  return { text, t }
}
