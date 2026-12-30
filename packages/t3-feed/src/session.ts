import {
  buildThreadFeed, createThreadFeedCache, deriveThreadFeedPresentation, formatWholeSecondsDuration, phrases,
  resolveSubagentRowPresentation, terminalAnswerIds, type Item, type ItemRow, type Selection,
} from '../upstream/t3.js'
import { workDetail, type WorkDetail } from './detail'
import { Models, type ModelButton, type ModelRequest } from './models'
import { PathReader } from './paths'
import { Providers, type Catalog, type OlderProvider } from './providers'
import { agentRow, drawRows, type AgentRow, type SessionRow } from './rows'
import type { Words } from './words'

export type SessionRun = {
  readonly id: string; readonly ordinal: number; readonly status: string
  readonly requestedAt?: string | null; readonly startedAt?: string | null; readonly completedAt?: string | null
  readonly modelSelection?: Selection | null
}
export type SessionInput = {
  readonly environmentId?: string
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
  /** What the pill above the composer says about this turn's agents: how many work, or how many are done. */
  readonly agents?: string
  /** The agents sheet is independent of which turns and tool groups are open. */
  readonly agentRows: readonly AgentRow[]
}
export type SessionLabels = Readonly<Record<
  'agentList' | 'ask' | 'copied' | 'copy' | 'end' | 'less' | 'more' | 'quiet' | 'share' | 'speak' | 'stop' | 'thread',
  string>>

const ACTIVE = ['preparing', 'starting', 'running', 'waiting']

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
    // A queued follow-up can have a higher ordinal than the run still producing the reply.
    const visible = runs.filter(run => run.status !== 'rolled_back' && run.status !== 'queued')
    const active = visible.filter(run => ACTIVE.includes(run.status)).at(-1)
    const last = active ?? visible.at(-1)
    const latest = last ? {
      runId: last.id, status: last.status, startedAt: last.startedAt ?? last.requestedAt ?? null,
      completedAt: last.completedAt ?? null,
    } : null
    const open = new Set(input.open ?? [])
    const since = active ? latest?.startedAt ?? null : null
    const turn = active ?? visible.filter(run => run.startedAt).at(-1)
    const { agents, agentRows } = this.agents(runs, turn, now, input.environmentId)
    const whole = buildThreadFeed(this.rows, { cache: this.cache, locale, resolve: say })
    const feed = deriveThreadFeedPresentation(
      whole, latest, open, open, since, false,
      this.cache, {
        toolCallVisibility: 'showAll', revealedMessageId: null,
        hasSubagents: agentRows.length > 0, environmentId: input.environmentId,
      }, say, locale)
    const rows = drawRows(feed, {
      words: this.words, providers: this.providers, runs, activeRun: active?.id ?? null, now,
      environmentId: input.environmentId,
      whole, answers: terminalAnswerIds(whole), paths: this.paths.read,
    })
    this.paths.settle()
    return {
      rows, agentRows,
      ...(since ? { workingSince: since } : {}), ...(agents ? { agents } : {}),
    }
  }

  /** T3 counts the agents of the turn at work, or of the last one, and any older agent that still works. */
  private agents(runs: readonly SessionRun[], turn: SessionRun | undefined, now: number, environmentId?: string) {
    const { say } = this.words
    const undone = new Set(runs.filter((run) => run.status === 'rolled_back').map(({ id }) => id))
    const found = new Map<string, { row: AgentRow; live: boolean; recent: boolean; time: number }>()
    for (const source of this.rows) {
      const { item } = source
      const run = item['runId']
      if (item.type !== 'subagent' || (typeof run === 'string' && undone.has(run))) continue
      const row = agentRow(source.sourceItemId, source, {
        now, environmentId, providers: this.providers, words: this.words,
      })
      const id = row.thread ?? `${source.sourceThreadId}:${item['subagentId'] ?? row.id}`
      const time = Date.parse(String(item['updatedAt'])) || 0
      if ((found.get(id)?.time ?? -1) > time) continue
      const { live } = resolveSubagentRowPresentation(item, false, say)
      found.set(id, { row: { ...row, id }, live, recent: run === turn?.id, time })
    }
    const all = [...found.values()].sort((a, b) => Number(b.live) - Number(a.live) || b.time - a.time
      || (a.row.id < b.row.id ? -1 : a.row.id > b.row.id ? 1 : 0))
    const live = all.filter(entry => entry.live).length
    const total = all.filter(entry => entry.live || entry.recent).length
    return {
      agents: live ? `${live}/${total}` : total ? say(phrases.agentsDone(total)) : '',
      agentRows: all.map(entry => entry.row),
    }
  }

  /** The words on the session's own controls. */
  labels(): SessionLabels {
    const { say } = this.words
    return {
      agentList: say(phrases.agentList()), ask: say(phrases.askAnything()),
      copied: say(phrases.copied()), copy: say(phrases.copyMessage()),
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
