import type { TFunction } from 'i18next'

import type { Campaign } from './newsletter-model'

/** Locale-aware numbers and moments, so the same figure reads the same on every screen. */

export const formatPercent = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: 'percent' }).format(value)

export const formatCount = (value: number, locale: string): string => new Intl.NumberFormat(locale).format(value)

export const formatMoment = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

export const formatDay = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))

export const formatHour = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

/** The status word and its moment in one phrase: "Sent 1 Oct 2026, 09:30", "Scheduled for …". */
export const statusSentence = (campaign: Campaign, t: TFunction<'commsNewsletter'>, locale: string): string => {
  switch (campaign.status) {
    case 'draft': return t('status.draft')
    case 'scheduled': return t('status.scheduledFor', { when: formatMoment(campaign.scheduledFor ?? campaign.updatedAt, locale) })
    case 'sending': return t('status.sending')
    case 'sent': return t('status.sentOn', { when: formatMoment(campaign.sentAt ?? campaign.updatedAt, locale) })
  }
}

/** A datetime-local input's value, in the browser's own zone. */
export const toLocalInput = (iso: string): string => {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export const fromLocalInput = (value: string): string | null => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}
