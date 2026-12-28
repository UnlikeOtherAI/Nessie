import {
  buildThreadFeed, createThreadFeedCache, deriveThreadFeedPresentation, formatWholeSecondsDuration, phrases,
  type Item, type ItemRow,
} from '../upstream/t3.js'
import { workDetail, type WorkDetail } from './detail.js'
import { Models, type ModelButton, type ModelRequest } from './models.js'
import { Providers, type Catalog, type OlderProvider } from './providers.js'
import { drawRows, type SessionRow } from './rows.js'
import type { Words } from './words.js'

export type SessionRun = {
  readonly id: string; readonly ordinal: number; readonly status: string
  readonly requestedAt?: string | null; readonly startedAt?: string | null; readonly completedAt?: string | null
}
export type SessionInput = {
  readonly items: readonly ItemRow[]
  readonly runs: readonly SessionRun[]
  readonly providers?: readonly OlderProvider[]
  readonly catalog?: Catalog | null
  /** Runs and tool groups a person opened, by their id. */
  readonly open?: readonly string[]
}
export type SessionView = {
  readonly rows: readonly SessionRow[]
  /** When the run at work began, for a line that counts up. */
  readonly workingSince?: string
}

const ACTIVE = ['queued', 'preparing', 'starting', 'running', 'waiting']

const same = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (typeof left !== 'object' || typeof right !== 'object' || !left || !right) return false
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => (
    same((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key])))
}

/** One open session. T3's rules reuse what they worked out for rows that did not change, so those keep their object. */
export class Session {
  private readonly cache = createThreadFeedCache()
  private rows: readonly ItemRow[] = []
  private providers = new Providers(null, [])

  constructor(private readonly words: Words) {}

  private keep(items: readonly ItemRow[]): readonly ItemRow[] {
    const known = new Map(this.rows.map((row) => [`${row.sourceThreadId}:${row.sourceItemId}`, row]))
    let changed = items.length !== this.rows.length
    const next = items.map((item, index) => {
      const old = known.get(`${item.sourceThreadId}:${item.sourceItemId}`)
      const row = old && same(old, item) ? old : item
      changed ||= row !== this.rows[index]
      return row
    })
    return changed ? next : this.rows
  }

  view(input: SessionInput, now = Date.now()): SessionView {
    this.rows = this.keep(input.items)
    this.providers = new Providers(input.catalog, input.providers ?? [])
    const { locale, say } = this.words
    const runs = [...input.runs].sort((left, right) => left.ordinal - right.ordinal)
    const last = runs.at(-1)
    const active = last && ACTIVE.includes(last.status) ? last : undefined
    const latest = last ? {
      runId: last.id, status: last.status, startedAt: last.startedAt ?? last.requestedAt ?? null,
      completedAt: last.completedAt ?? null,
    } : null
    const open = new Set(input.open ?? [])
    const since = active ? latest?.startedAt ?? null : null
    const feed = deriveThreadFeedPresentation(
      buildThreadFeed(this.rows, { cache: this.cache, locale, resolve: say }), latest, open, open, since, false,
      this.cache, {
        toolCallVisibility: 'showAll', revealedMessageId: null,
        hasSubagents: this.rows.some(({ item }) => item.type === 'subagent'),
      }, say, locale)
    const rows = drawRows(feed, {
      words: this.words, providers: this.providers, runs, activeRun: active?.id ?? null, now,
    })
    return { rows, ...(since ? { workingSince: since } : {}) }
  }

  /** "Working for 1m 12s", said again each second by the screen. */
  working(since: string, now = Date.now()): string {
    const { say } = this.words
    return say(phrases.workingFor(formatWholeSecondsDuration(Math.max(0, now - Date.parse(since)), say)))
  }

  detail(item: Item): WorkDetail { return workDetail(item, this.words) }

  models(request: ModelRequest, input?: Pick<SessionInput, 'catalog' | 'providers'>): Models {
    if (input) this.providers = new Providers(input.catalog, input.providers ?? [])
    return new Models(this.providers, this.words, request)
  }

  button(request: ModelRequest): ModelButton { return this.models(request).button() }
}
