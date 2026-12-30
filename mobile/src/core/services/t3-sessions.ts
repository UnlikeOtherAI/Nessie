import {
  Changes, FileTree, Session, pathsIn, threadDestination, threadLookup, wordsFor, type Catalog, type ChangedFile,
  type FavoriteChange, type FileEntry, type FileLine, type ModelButton, type ModelPicker, type ModelRequest,
  type OlderProvider, type SessionInput, type SessionLabels, type SessionRow, type SessionRun, type ThreadMachine,
  type ThreadOrigin, type WorkDetail, type Words,
} from '@nessie/t3-feed'
import { languageFromInterface } from '../../../../admin/src/i18n/languages'
import { t3ListsIn, t3ProjectMark, t3SessionChoices } from '../navigation/menus/dev-t3'

type Message = { id: string; kind: string; text: string; at: string | null }
/** A message sent from this phone that the computer has not reported back yet. */
type Sent = { id: string; text: string; at: string; note?: string }
/** What the phone has of a session: its merged history and the runs. */
type Detail = { environmentId?: string; items: SessionInput['items']; runs: SessionRun[]; messages: Message[] }
type Models = { catalog?: Catalog | null; providers: OlderProvider[] }

export type T3SessionAsk = { locale: string; request: ModelRequest } & (
  /** `detail` and `models` come along when they changed. Without ones to draw from the answer is null. */
  | { kind: 'rows'; detail?: Detail; models?: Models; open: string[]; sent: Sent[] }
  | { kind: 'work'; item: Parameters<Session['detail']>[0] }
  | { kind: 'working'; since: string }
  | { kind: 'destination'; href: string; machines?: ThreadMachine[]; origin?: ThreadOrigin; executorId?: string }
  | { kind: 'threadLabels'; hrefs: string[]; machines: ThreadMachine[]; origin: ThreadOrigin }
  | { kind: 'sessions'; machine: ThreadMachine; current: string }
  | { kind: 'picker'; models?: Models }
  | { kind: 'pick'; key: string }
  | { kind: 'option'; id: string; value: string | boolean }
  | { kind: 'star'; key: string }
  /** `entries` and `diff` come once, as the computer sent them. `open` says how many lines of a file to show. */
  | { kind: 'files'; entries?: FileEntry[]; open: string[]; find: string }
  | { kind: 'changes'; diff?: string; open: Record<string, number> }
)
export type T3SessionDrawing = {
  rows: SessionRow[]
  agentRows: readonly SessionRow[]
  threadLinks: string[]
  button: ModelButton
  labels: SessionLabels
  workingSince?: string
  agents?: string
}
/** What the composer has chosen. `save` means the session has it at once, without waiting for a message. */
export type T3SessionChoice = { selection: ModelRequest['selection']; runtimeMode: string; save: boolean }

/** How many seconds of "Working for 1m 12s" are said at once, so that a clock need not ask each second. */
const SECONDS = 60

const plain = ({ id, kind, text, at }: Message, last: boolean): SessionRow => {
  const base = { id, text, at: at ?? '', ...pathsIn(text) }
  if (kind === 'user') return { kind: 'user', ...base, grouped: false }
  if (kind === 'assistant') return { kind: 'assistant', ...base, done: last }
  return { kind: 'work', id, item: '', label: text, icon: 'message', failed: false, live: false, opens: false }
}

/** Resolve all visible links against one authorised list. The message itself stays untouched for copy and share. */
const threadLabels = ({ hrefs, machines, origin }: Extract<T3SessionAsk, { kind: 'threadLabels' }>) => {
  const lists = t3ListsIn(machines).filter(machine => machine.enabled && !machine.serviceOnly)
  const find = threadLookup(lists, origin)
  const snapshots = new Map(lists.map(({ executorId, snapshot }) => [executorId, {
    environmentId: snapshot?.environmentId, rows: new Map(snapshot?.rows.map(row => [row.id, row])),
  }]))
  return Object.fromEntries(hrefs.flatMap(href => {
    const target = find(href)
    if (!target) return []
    const snapshot = snapshots.get(target.executorId)
    if (!snapshot || snapshot.environmentId !== target.environmentId) return []
    const row = snapshot.rows.get(target.threadId)
    if (!row) return []
    const title = row.title?.trim()
    if (!title) return []
    return [[href, { title, project: row.projectTitle ?? '', ...t3ProjectMark(row) }] as const]
  }))
}

const threadLinksIn = (rows: SessionRow[]): string[] => {
  const hrefs = new Set<string>()
  for (const row of rows) {
    if (!('paths' in row) || !row.paths) continue
    for (const [href, chip] of Object.entries(row.paths)) if (chip.thread) hrefs.add(href)
  }
  return [...hrefs].sort()
}

class OpenSession {
  private detail: Detail | null = null
  private models: Models | null = null
  private files: FileTree | null = null
  private changes: Changes | null = null

  constructor(private readonly session: Session, private readonly words: Words) {}

  answer(ask: T3SessionAsk): unknown {
    const { request } = ask
    switch (ask.kind) {
      case 'rows': return this.rows(ask)
      case 'work': return this.session.detail(ask.item) satisfies WorkDetail
      case 'working': return this.working(ask.since)
      case 'sessions': {
        const locale = languageFromInterface([ask.locale]) ?? 'en-GB'
        return t3SessionChoices(ask.machine, locale, ask.current)
      }
      case 'files': {
        if (ask.entries) this.files = new FileTree(ask.entries)
        return this.files && this.files.lines(new Set(ask.open), ask.find) satisfies FileLine[]
      }
      case 'changes': {
        if (ask.diff !== undefined) this.changes = new Changes(ask.diff)
        return this.changes && this.changes.list(ask.open, this.words) satisfies ChangedFile[]
      }
      case 'picker':
        this.models = ask.models ?? this.models
        return this.models && this.modelsFor(request).picker() satisfies ModelPicker
      case 'star': return this.models && this.modelsFor(request).star(ask.key) satisfies readonly FavoriteChange[]
      case 'pick': {
        if (!this.models) return null
        const models = this.modelsFor(request)
        const selection = models.pick(ask.key)
        return selection && this.choice(request, selection, models.modeFor(ask.key))
      }
      case 'option': {
        if (!this.models) return null
        if (ask.id === 'runtimeMode') {
          return { selection: request.selection, runtimeMode: String(ask.value), save: false } satisfies T3SessionChoice
        }
        const selection = this.modelsFor(request).setOption(ask.id, ask.value)
        return selection && this.choice(request, selection, request.runtimeMode ?? '')
      }
    }
  }

  private modelsFor(request: ModelRequest) { return this.session.models(request, this.models ?? undefined) }

  /** T3 keeps another account's model a draft until a message goes to it, because that hands the session over. */
  private choice(request: ModelRequest, selection: NonNullable<ModelRequest['selection']>, runtimeMode: string) {
    const held = Boolean(this.models?.catalog)
    const save = held && selection.instanceId === request.stored?.instanceId
    return { selection, runtimeMode, save } satisfies T3SessionChoice
  }

  private rows({ detail, models, open, request, sent }: Extract<T3SessionAsk, { kind: 'rows' }>) {
    this.detail = detail ?? this.detail
    this.models = models ?? this.models
    if (!this.detail || !this.models) return null
    const { items, messages, runs, environmentId } = this.detail
    const view = this.session.view({ ...this.models, environmentId, items, runs, open })
    const rows = items.length ? [...view.rows] : messages.map((message, index) => (
      plain(message, messages[index + 1]?.kind !== 'assistant')))
    const known = new Set([
      ...messages.map(({ id }) => id), ...items.flatMap(({ item }) => [item.id, String(item['messageId'] ?? '')]),
    ])
    const waiting = sent.filter(({ id }) => !known.has(id))
      .map((message): SessionRow => ({ kind: 'user', grouped: false, ...message, ...pathsIn(message.text) }))
    rows.push(...waiting)
    return {
      ...view, rows, threadLinks: threadLinksIn(rows),
      button: this.modelsFor(request).button(), labels: this.session.labels(),
    } satisfies T3SessionDrawing
  }

  private working(since: string) {
    const from = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 1000))
    const start = Date.parse(since)
    return { from, says: Array.from({ length: SECONDS }, (_, index) => (
      this.session.working(since, start + (from + index) * 1000))) }
  }
}

/**
 * T3 Code's own rules for a session, run for the screens that draw one: which rows there are, what a tool did, and
 * which models may be picked. SwiftUI and Compose ask by their screen's name and draw what comes back.
 */
export class T3Sessions {
  private readonly open = new Map<string, { locale: string; session: Promise<OpenSession> }>()

  async run(screen: string, ask: T3SessionAsk): Promise<unknown> {
    if (ask.kind === 'threadLabels') return threadLabels(ask)
    if (ask.kind === 'destination') {
      // A ticket has no trusted origin. Require an advertised match on its own computer when it names one.
      const machines = ask.machines?.filter(row => !ask.executorId || row.executorId === ask.executorId)
      return threadDestination(ask.href, machines, ask.origin)
    }
    const { locale } = ask
    let held = this.open.get(screen)
    if (held?.locale !== locale) {
      held = { locale, session: wordsFor(locale).then(words => new OpenSession(new Session(words), words)) }
      this.open.set(screen, held)
    }
    return (await held.session).answer(ask)
  }

  leave(screen: string): void { this.open.delete(screen) }
  clear(): void { this.open.clear() }
}
