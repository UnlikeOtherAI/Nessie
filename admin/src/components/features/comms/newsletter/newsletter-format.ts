import type { TFunction } from 'i18next'
import type { NewsletterCampaignSummary, NewsletterPicturesFolder } from '@nessie/schemas'

/** Locale-aware numbers and moments, so the same figure reads the same on every screen. */

export const formatPercent = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 1, style: 'percent' }).format(value)

export const formatCount = (value: number, locale: string): string => new Intl.NumberFormat(locale).format(value)

/** The pictures folder as a person finds it: its place — the space and the folders above it — then its own name. */
export const picturesFolderLabel = (folder: Pick<NewsletterPicturesFolder, 'name' | 'path'>): string =>
  [folder.path, folder.name].filter(Boolean).join(' › ')

export const formatMoment = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))

export const formatDay = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(iso))

export const formatHour = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso))

type Stated = Pick<NewsletterCampaignSummary, 'counts' | 'paused' | 'scheduledFor' | 'sentAt' | 'status' | 'updatedAt'>

/**
 * The status word and its moment in one phrase: "Sent 1 Oct 2026, 09:30",
 * "Goes out …". One that is going out says how far it has got, and a paused
 * one that it waits.
 */
export const statusSentence = (campaign: Stated, t: TFunction<'commsNewsletter'>, locale: string): string => {
  switch (campaign.status) {
    case 'draft': return t('status.editedOn', { when: formatMoment(campaign.updatedAt, locale) })
    case 'scheduled': return t('status.scheduledFor', { when: formatMoment(campaign.scheduledFor ?? campaign.updatedAt, locale) })
    case 'sending':
      if (campaign.paused) return t('status.pausedUntil', { when: formatHour(campaign.paused.until, locale) })
      return campaign.counts
        ? t('status.sentSoFar', {
            sent: formatCount(campaign.counts.sent, locale), total: formatCount(campaign.counts.recipients, locale),
          })
        : t('status.sending')
    case 'sent': return t('status.sentOn', { when: formatMoment(campaign.sentAt ?? campaign.updatedAt, locale) })
  }
}

/** The hour most past campaigns went out at, as "08:30", or nothing before the first send. */
export const usualSendHour = (campaigns: ReadonlyArray<Pick<NewsletterCampaignSummary, 'sentAt'>>): string | null => {
  const hours = campaigns.flatMap((campaign) => (campaign.sentAt ? [new Date(campaign.sentAt)] : []))
  if (hours.length === 0) return null
  const tally = new Map<string, number>()
  for (const date of hours) {
    const key = `${date.getHours()}:${date.getMinutes()}`
    tally.set(key, (tally.get(key) ?? 0) + 1)
  }
  const [best] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0] ?? []
  if (!best) return null
  const [hour, minute] = best.split(':').map(Number)
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** The browser's own zone, named the way a person reads it: "Europe/Prague". */
export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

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
