import type { CommercialNotice } from '@nessie/schemas'

export const commercialNoticeText = (
  notice: CommercialNotice, translate: (key: string, options?: Record<string, string>) => string, locale: string,
): string => {
  const options = { ns: 'billing', category: translate(`commercial.category.${notice.category}`, { ns: 'billing' }),
    deadline: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric',
      hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(new Date(notice.graceEndsAt)) }
  const key = notice.category === 'phone' && notice.stage === 'final_warning' ? 'phoneFinal' : notice.stage
  return translate(`commercial.${key}`, options)
}
