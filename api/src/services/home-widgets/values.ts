import {
  addZonedDays, HOME_WIDGET_LIMITS, zonedDateOf, zonedInstant,
  type HomeWidgetScalar, type HomeWidgetSource, type HomeWidgetSourceContent, type ZonedDate,
} from '@nessie/schemas'
import { compileSandboxedJmespath, evaluateSandboxedJmespath } from '@nessie/team-admin'

/** What a stored read may leave open until it runs: whose it is, and when. */
export type HomeWidgetClock = { now: Date; timeZone: string; userId: string }

const PLACEHOLDER = /\{\{\s*(today|dayStart|weekStart|monthStart|now|me|timeZone)\s*(?:([+-])\s*(\d{1,4})\s*)?\}\}/g

const dateText = ({ year, month, day }: ZonedDate) =>
  `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`

const placeholder = (name: string, offset: number, clock: HomeWidgetClock): string => {
  if (name === 'me') return clock.userId
  if (name === 'timeZone') return clock.timeZone
  if (name === 'now') return new Date(clock.now.getTime() + offset * 3_600_000).toISOString()
  const today = zonedDateOf(clock.now, clock.timeZone)
  if (name === 'today') return dateText(addZonedDays(today, offset))
  if (name === 'dayStart') return zonedInstant(addZonedDays(today, offset), 0, clock.timeZone).toISOString()
  if (name === 'monthStart') {
    const month = new Date(Date.UTC(today.year, today.month - 1 + offset, 1))
    return dateText({ year: month.getUTCFullYear(), month: month.getUTCMonth() + 1, day: 1 })
  }
  const weekday = (new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay() + 6) % 7
  return dateText(addZonedDays(today, offset * 7 - weekday))
}

/** The arguments a stored read runs with now. */
export const fillHomeWidgetArguments = <T>(value: T, clock: HomeWidgetClock): T => {
  const fill = (part: unknown): unknown => {
    if (typeof part === 'string') return part.replace(PLACEHOLDER, (_whole, name: string, sign: string | undefined,
      amount: string | undefined) => placeholder(name, Number(amount ?? 0) * (sign === '-' ? -1 : 1), clock))
    if (Array.isArray(part)) return part.map(fill)
    if (part && typeof part === 'object') {
      return Object.fromEntries(Object.entries(part).map(([key, inner]) => [key, fill(inner)]))
    }
    return part
  }
  return fill(value) as T
}

const MAX_TEXT = 300
/** One value a widget can draw. A list or an object has none, and says so to the designer. */
const scalarOf = (value: unknown): HomeWidgetScalar | undefined => {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT - 1)}…` : value
  return undefined
}

const hashOf = (entries: Record<string, string>) =>
  `{${Object.entries(entries).map(([key, expression]) => `"${key}": (${expression})`).join(', ')}}`

type Kept = { ok: true; content: HomeWidgetSourceContent } | { ok: false; reason: string }

/** Keep only what the widget shows. Everything else in the answer stays on the server. */
export const keepHomeWidgetValues = async (source: HomeWidgetSource, answer: unknown): Promise<Kept> => {
  const written = [...Object.entries(source.values ?? {}),
    ...(source.rows ? [['rows.at', source.rows.at] as const, ...Object.entries(source.rows.columns)] : [])]
  for (const [name, expression] of written) {
    const problem = compileSandboxedJmespath(expression)
    if (problem) return { ok: false, reason: `${name}: ${problem}` }
  }
  const { rows } = source
  const expression = hashOf({
    ...(source.values && Object.keys(source.values).length ? { values: hashOf(source.values) } : {}),
    ...(rows ? {
      count: `length(not_null((${rows.at}), \`[]\`))`,
      rows: `(${rows.at}) | [:${rows.max ?? HOME_WIDGET_LIMITS.rows}].${hashOf(rows.columns)}`,
    } : {}),
  })
  const evaluated = await evaluateSandboxedJmespath(expression, answer)
  if (!evaluated.ok) return { ok: false, reason: evaluated.error }
  const result = evaluated.value as {
    values?: Record<string, unknown>; rows?: Record<string, unknown>[] | null; count?: number
  }
  const reasons: string[] = []
  const scalars = (record: Record<string, unknown>, where: string) => Object.fromEntries(
    Object.entries(record).map(([key, value]) => {
      const scalar = scalarOf(value)
      if (scalar === undefined) reasons.push(`${where}${key} is ${Array.isArray(value) ? 'a list' : 'an object'}, not one value`)
      return [key, scalar ?? null]
    }))
  const values = { ...(rows ? { count: result.count ?? 0 } : {}), ...scalars(result.values ?? {}, '') }
  const kept = rows ? (result.rows ?? []).map(row => scalars(row, 'rows.')) : undefined
  if (reasons.length) return { ok: false, reason: [...new Set(reasons)].join('; ') }
  return { ok: true, content: { values, ...(kept ? { rows: kept } : {}) } }
}
