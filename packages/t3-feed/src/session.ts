import {
  buildThreadFeed, createThreadFeedCache, deriveThreadFeedPresentation, formatWholeSecondsDuration, phrases,
  resolvePendingHandoff, resolveSubagentRowPresentation, terminalAnswerIds, type Item, type ItemRow, type Selection,
} from '../upstream/t3.js'
import { workDetail, type WorkDetail } from './detail'
import { Models, type ModelButton, type ModelRequest } from './models'
import { PathReader } from './paths'
import { Providers, type Catalog, type OlderProvider } from './providers'
import { drawRows, type SessionRow } from './rows'
import type { Words } from './words'

export type SessionRun = {
  readonly id: string; readonly ordinal: number; readonly status: string
  readonly requestedAt?: string | null; readonly startedAt?: string | null; readonly completedAt?: string | null
  readonly modelSelection?: Selection | null
}
export type SessionInput = {
  readonly items: readonly ItemRow[]
  readonly runs: readonly SessionRun[]
  readonly providers?: readonly OlderProvider[]
  readonly catalog?: Catalog | null
  /** Runs and tool groups a person opened, by their id. */
  readonly open?: readonly string[]
  /** The model the next message goes to, which may be another account's than the last run's. */
  readonly selection?: Selection | null
}
export type SessionView = {
  readonly rows: readonly SessionRow[]
  /** When the run at work began, for a line that counts up. */
  readonly workingSince?: string
  /** What the pill above the composer says about this turn's agents: how many work, or how many are done. */
  readonly agents?: string
}
export type SessionLabels = Readonly<Record<
  'ask' | 'copied' | 'copy' | 'end' | 'less' | 'more' | 'quiet' | 'share' | 'speak' | 'stop' | 'thread', string>>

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
  private readonly paths = new PathReader()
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
    const whole = buildThreadFeed(this.rows, { cache: this.cache, locale, resolve: say })
    const feed = deriveThreadFeedPresentation(
      whole, latest, open, open, since, false,
      this.cache, {
        toolCallVisibility: 'showAll', revealedMessageId: null,
        hasSubagents: this.rows.some(({ item }) => item.type === 'subagent'),
      }, say, locale)
    const rows = drawRows(feed, {
      words: this.words, providers: this.providers, runs, activeRun: active?.id ?? null, now,
      answers: terminalAnswerIds(whole), paths: this.paths.read,
    })
    this.paths.settle()
    const pending = this.pending(runs, input.selection)
    const agents = this.agents(runs, active)
    return {
      rows: pending ? [...rows, pending] : rows,
      ...(since ? { workingSince: since } : {}), ...(agents ? { agents } : {}),
    }
  }

  /** The divider that says which model the next message moves the session to. */
  private pending(runs: readonly SessionRun[], selection: Selection | null | undefined): SessionRow | null {
    const ran = runs.filter((run) => run.modelSelection)
      .map((run) => ({ contextHandoffId: null, ...run, startedAt: run.startedAt ?? null }))
    const move = resolvePendingHandoff(
      { runs: ran, visibleTurnItems: this.rows }, selection, this.providers.catalog.providers)
    return move && {
      kind: 'divider', id: 'handoff-pending', icon: 'handoff', label: this.words.say(phrases.handoffPending()),
      live: false, failed: false,
      from: move.from.map((end) => this.providers.end(end)), to: this.providers.end(move.to),
    }
  }

  /** T3 counts the agents of the turn at work, or of the last one, and any older agent that still works. */
  private agents(runs: readonly SessionRun[], active: SessionRun | undefined): string {
    const { say } = this.words
    const turn = active ?? runs.filter((run) => run.startedAt && run.status !== 'rolled_back').at(-1)
    const undone = new Set(runs.filter((run) => run.status === 'rolled_back').map(({ id }) => id))
    const found = new Map(this.rows.flatMap(({ item }) => {
      const run = item['runId']
      if (item.type !== 'subagent' || (typeof run === 'string' && undone.has(run))) return []
      const { live } = resolveSubagentRowPresentation(item, false, say)
      return live || run === turn?.id ? [[item['childThreadId'] ?? item.id, live] as const] : []
    }))
    const live = [...found.values()].filter(Boolean).length
    return live ? `${live}/${found.size}` : found.size ? say(phrases.agentsDone(found.size)) : ''
  }

  /** The words on the session's own controls. */
  labels(): SessionLabels {
    const { say } = this.words
    return {
      ask: say(phrases.askAnything()), copied: say(phrases.copied()), copy: say(phrases.copyMessage()),
      end: say(phrases.scrollToEnd()), less: say(phrases.showLess()), more: say(phrases.showFullMessage()),
      quiet: say(phrases.stopReading()), share: say(phrases.shareResponse()), speak: say(phrases.readAloud()),
      stop: say(phrases.stopAgent()), thread: say(phrases.openThread()),
    }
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
