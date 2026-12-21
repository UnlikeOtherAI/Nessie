export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]
const FALLBACK_TIME_ZONES = ['Europe/Prague', 'Europe/London', 'Europe/Paris',
  'Europe/Berlin', 'America/New_York', 'Asia/Tokyo', 'UTC']
type SupportedValuesIntl = typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }
export const getTimeZoneOptions = (selected: string) => {
  const values = (Intl as SupportedValuesIntl).supportedValuesOf?.('timeZone') ?? FALLBACK_TIME_ZONES
  return [...new Set([selected, ...values].filter(Boolean))].sort((a, b) => a.localeCompare(b))
}
