import { PROVIDER_LABEL, type BoardSourceRecord } from './hooks'
import i18n from '../../i18n/i18n'
import { formatRelativeTime } from '../../i18n/formatters'

const sourceText = (key: string, values?: Record<string, string | number>): string =>
  i18n.t(`sourceHealth.${key}`, { ns: 'projects', ...values })

/**
 * The one reading of a connected source's health, shared by every surface
 * that answers "is what I am looking at current?" — the board's Configure
 * menu today. It used to live inside `SourceStatusStrip`; when the strip
 * retired into the menu the logic moved here rather than being copied,
 * because two spellings of "synced 5 min ago" would drift.
 *
 * Every health state names its own remedy — the standard is
 * docs/standards/capability-health-alerts.md.
 */
export const SOURCE_HEALTH: Record<
  BoardSourceRecord['healthState'],
  { remedy: Exclude<BoardSourceRecord['healthState'], 'active'> | null; tone: 'danger' | 'muted' | 'warning' }
> = {
  active: { remedy: null, tone: 'muted' },
  paused: { remedy: 'paused', tone: 'warning' },
  needs_reauthorization: { remedy: 'needs_reauthorization', tone: 'danger' },
  owner_inactive: { remedy: 'owner_inactive', tone: 'danger' },
  misconfigured: { remedy: 'misconfigured', tone: 'warning' },
  error: { remedy: 'error', tone: 'danger' },
}

export const sourceFreshness = (iso: string | null): string => {
  if (!iso) return sourceText('notSynced')
  const relative = formatRelativeTime(iso, i18n.resolvedLanguage ?? i18n.language ?? 'en-GB')
  return relative ? sourceText('syncedRelative', { time: relative }) : sourceText('notSynced')
}

/**
 * How this source hears about a change: pushed by the provider, or noticed on
 * the next poll. Named because the difference is seconds against minutes, and
 * because a person who has just pressed Sync twice deserves to know which one
 * they are waiting for.
 */
export const sourceDelivery = (source: BoardSourceRecord): string | null => {
  if (source.webhookActive) return sourceText('live')
  if (source.pollingIntervalMinutes === null) return null
  return sourceText('everyMinutes', { count: source.pollingIntervalMinutes })
}

/**
 * The sentence a surface shows under a source's name:
 * `Linear KiloMayo · synced 5 min ago · read-only · every 5 min`, with the
 * health remedy standing in for the freshness whenever there is one — the
 * remedy is the answer to the freshness question then.
 */
export const sourceStatusDetail = (source: BoardSourceRecord): string => {
  const remedy = SOURCE_HEALTH[source.healthState].remedy
  const mode = sourceDelivery(source)
  return [
    `${PROVIDER_LABEL[source.provider]} ${source.name}`,
    remedy ? sourceText(`remedy.${remedy}`) : sourceFreshness(source.lastSyncCompletedAt),
    source.writeMode === 'read_only' ? sourceText('readOnly') : null,
    mode && !remedy ? mode : null,
  ].filter((part): part is string => part !== null).join(' · ')
}
