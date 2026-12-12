import type {
  TableDetailResponse, TableHistoryEntry, TableQuery, TableQueryDraftResponse, TableTypeChangePreviewRequest,
  TableView, TableViewSaveRequest,
} from '@nessie/schemas'
import { ASHA, SCOUT } from './mock-data'

// The question panel's half of the Tables fixture: what Ask meets, saving a
// view, the type-change preview, the history the agent line reads, and a
// stand-in for the activity socket that announces an agent's writes.

/** What the fixture's Ask a question, Save as a view and live changes meet. */
export type QueryFixtureSwitches = {
  /**
   * `count`: a count of food venues with an email, answered in the panel;
   * `rows`: rows in Hollowmere, shown in the grid; `deep`: a filter deeper
   * than one group, which stays as code; `cannot`: the model's reason;
   * `unavailable`: build it by hand; `error`: the request failed.
   */
  draft: 'count' | 'rows' | 'deep' | 'cannot' | 'unavailable' | 'error'
  /** `agent`: Scout writes to Venues every few seconds while the page is open. */
  live: 'off' | 'agent'
  /** What a type change's preview answers: everything converts, or 38 values would be emptied. */
  preview: 'converts' | 'empties'
}

type Json = Record<string, unknown> | unknown[]
type Answer = { ok: unknown } | { refuse: { status: number; code: string; details?: Json } }

const where = (...items: NonNullable<TableQuery['where']>[]): NonNullable<TableQuery['where']> =>
  items.length === 1 ? items[0] as NonNullable<TableQuery['where']> : { kind: 'and', items }

const DRAFTS: Record<'count' | 'rows' | 'deep', TableQuery> = {
  count: { version: '0', mode: 'aggregate', from: 'venues', dimensions: [], metrics: [{ id: 'n', op: 'count' }],
    take: 1, where: where({ kind: 'predicate', field: 'category', op: 'eq', value: 'food' },
      { kind: 'predicate', field: 'email', op: 'isNotNull' }) },
  rows: { version: '0', mode: 'records', from: 'venues', take: 200, order: [{ by: 'capacity', dir: 'desc' }],
    where: { kind: 'predicate', field: 'town', op: 'eq', value: 'hollowmere', caseInsensitive: true } },
  deep: { version: '0', mode: 'records', from: 'venues', take: 200, where: { kind: 'and', items: [{ kind: 'or',
    items: [{ kind: 'and', items: [{ kind: 'predicate', field: 'town', op: 'eq', value: 'Saltwick' },
      { kind: 'predicate', field: 'researched', op: 'eq', value: false }] },
    { kind: 'predicate', field: 'capacity', op: 'gte', value: 150 }] }] } },
}

const draftAnswer = (switches: QueryFixtureSwitches): Answer => {
  if (switches.draft === 'error') return { refuse: { status: 503, code: 'busy' } }
  const response: TableQueryDraftResponse = switches.draft === 'cannot'
    ? { state: 'cannot', reason: 'There is no column for opening hours.' }
    : switches.draft === 'unavailable' ? { state: 'unavailable' }
      : { state: 'drafted', query: DRAFTS[switches.draft] }
  return { ok: response }
}

/** Newest first: Scout's latest change when the agent is at work, Asha's otherwise. */
const history = (detail: TableDetailResponse, seq: number, agent: boolean): TableHistoryEntry[] => [{
  seq, at: new Date().toISOString(), actor: agent ? SCOUT : ASHA, runId: null, tableId: detail.table.id,
  kind: 'rows.update', rowCount: 1, detail: {}, restorable: false,
}]

export const installQueryApi = (switches: QueryFixtureSwitches) => {
  let seq = 40
  let views = 0

  /** The answer for a request under `/api/v1/tables/:tableId`, or null when it is another half's. */
  const answer = (
    current: TableDetailResponse, rest: string, method: string, body: unknown,
    saveDetail: (detail: TableDetailResponse) => void,
  ): Answer | null => {
    if (rest === '/query-draft' && method === 'POST') return draftAnswer(switches)
    if (rest === '/history' && method === 'GET') {
      return { ok: { entries: history(current, seq, switches.live === 'agent') } }
    }
    if (rest === '/views' && method === 'POST') {
      views += 1
      const request = body as TableViewSaveRequest
      const at = new Date().toISOString()
      const id = `7c000000-0000-4000-8000-0000000001${String(views).padStart(2, '0')}`
      const view: TableView = { id,
        tableId: current.table.id, name: request.name, query: request.query,
        layout: { hiddenColumns: [], widths: {}, footer: {}, ...request.layout },
        position: current.views.length + 1, createdAt: at, createdBy: ASHA.actor, updatedAt: at,
        updatedBy: ASHA.actor, dropped: [] }
      saveDetail({ ...current, views: [...current.views, view] })
      return { ok: view }
    }
    const preview = /^\/columns\/([^/]+)\/type-preview$/.exec(rest)
    if (preview && method === 'POST') {
      const to = body as TableTypeChangePreviewRequest
      const empties = switches.preview === 'empties'
      return { ok: { columnId: preview[1], toKind: to.kind, rowsChecked: current.table.rowCount,
        unconvertible: empties ? 38 : 0, examples: empties ? ['about 40', 'n/a', 'tbc'] : [],
        rowIds: empties ? ['r-3', 'r-9'] : [] } }
    }
    return null
  }

  /**
   * The activity socket, stood in for: once subscribed, when Scout is at
   * work, it announces a change to Venues every four seconds, after
   * `onChange` has changed a row the way Scout would.
   */
  const installSocket = (tableId: string, onChange: () => void) => {
    class FixtureSocket extends EventTarget {
      static readonly CONNECTING = 0
      static readonly OPEN = 1
      static readonly CLOSING = 2
      static readonly CLOSED = 3
      readyState = 0
      private timer: number | undefined
      constructor() {
        super()
        window.setTimeout(() => { this.readyState = 1; this.dispatchEvent(new Event('open')) }, 10)
      }
      send(frame: string) {
        const message = JSON.parse(frame) as { type?: string }
        if (message.type !== 'set_subscriptions') return
        if (switches.live !== 'agent' || this.timer !== undefined) return
        this.timer = window.setInterval(() => {
          onChange()
          seq += 1
          this.emit({ type: 'event', event: 'table.changed', data: { tableId, seq }, ts: new Date().toISOString() })
        }, 4_000)
      }
      close() {
        window.clearInterval(this.timer)
        this.readyState = 3
        this.dispatchEvent(new Event('close'))
      }
      private emit(message: unknown) {
        this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message) }))
      }
    }
    Object.assign(window, { WebSocket: FixtureSocket })
  }

  return { answer, installSocket }
}
