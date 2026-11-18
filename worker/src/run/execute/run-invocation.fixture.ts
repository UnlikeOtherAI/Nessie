import assert from 'node:assert/strict'
import { RUN_INVOCATION_LEASE_MS } from '@nessie/team-admin'

type Row = Record<string, unknown>
type Sql = { text: string; values: unknown[] }
export const fixtureSql = (args: unknown[]): Sql => {
  const first = args[0]
  if (first && typeof first === 'object' && 'text' in first && 'values' in first) return first as Sql
  assert(Array.isArray(first), 'expected parameterized SQL')
  return { text: first.join('?'), values: args.slice(1) }
}

/** Model the owned SQL boundary, including failed predicates and closed-unknown late evidence. */
export const createInvocationFixture = (root: Row) => {
  const rows = new Map<string, Row>()
  const live = (row: Row) => row.state === 'reserved' && Number(row.reconcileAfter) > Date.now()
  const matches = (row: Row | undefined, id: unknown, runId: unknown, token: unknown, rootId?: unknown) =>
    row !== undefined && row.id === id && row.runId === runId && row.executorToken === token
      && (rootId === undefined || row.rootRunId === rootId)
  const query = ({ text, values: v }: Sql): Row[] | undefined => {
    if (!text.includes('run_invocations')) return undefined
    if (text.includes('closed_reason IN')) {
      const [rootId, ...rest] = v
      const reasons = rest.slice(-2), ids = rest.slice(0, -2)
      return [...rows.values()].filter(row => row.rootRunId === rootId && ids.includes(row.id)
        && row.state === 'closed_unknown' && reasons.includes(row.closedReason)).map(row => ({ id: row.id }))
    }
    if (text.includes('INSERT INTO run_invocations')) {
      const [runId, token, id, rootId, insertedToken, kind, tokens, calls, tools, activeMs, orchestration] = v
      if (root.id !== runId || root.executorToken !== token || root.status !== 'running') return []
      assert.equal(root.id, rootId, 'fixture only contains its selected root')
      assert.equal(insertedToken, token)
      assert(kind === 'inference' || kind === 'tool')
      for (const amount of [tokens, calls, tools, activeMs]) {
        assert(amount === null || Number.isSafeInteger(amount) && Number(amount) >= 0)
      }
      assert(!rows.has(String(id)), 'invocation primary key must be unique')
      rows.set(String(id), { id, rootRunId: rootId, runId, executorToken: token, kind, state: 'reserved',
        reservedTokens: tokens, reservedCalls: calls, reservedToolCalls: tools, reservedActiveMs: activeMs,
        orchestration, reconcileAfter: new Date(Date.now() + RUN_INVOCATION_LEASE_MS), settledAt: null,
        closedReason: null, actualTokens: null, actualCalls: null, actualToolCalls: null, actualActiveMs: null })
      return [{ id }]
    }
    if (text.includes('RETURNING state')) {
      const [wanted, reasonState, tokens, calls, tools, activeMs, id, rootId, runId, token] = v
      assert.equal(wanted, reasonState)
      const row = rows.get(String(id))
      if (!matches(row, id, runId, token, rootId) || !['reserved', 'closed_unknown'].includes(String(row!.state))) {
        return []
      }
      const priorState = row!.state
      row!.state = live(row!) ? wanted : 'closed_unknown'
      row!.closedReason = priorState === 'closed_unknown' ? row!.closedReason
        : Number(row!.reconcileAfter) <= Date.now() ? 'owner_lease_expired'
          : wanted === 'closed_unknown' ? 'outcome_unknown' : null
      for (const [key, amount] of Object.entries({ actualTokens: tokens, actualCalls: calls,
        actualToolCalls: tools, actualActiveMs: activeMs })) {
        if (amount !== null) {
          assert(Number.isSafeInteger(amount) && Number(amount) >= 0)
          row![key] = Math.max(Number(row![key] ?? 0), Number(amount))
        }
      }
      row!.settledAt ??= new Date()
      return [{ state: row!.state }]
    }
    assert(text.includes('SELECT id FROM run_invocations'), 'unmodelled invocation query')
    const [rootId, runId, ...ids] = v
    return [...rows.values()].filter(row => row.rootRunId === rootId && row.runId === runId
      && ids.includes(row.id) && (text.includes('FOR UPDATE') || live(row))).map(row => ({ id: row.id }))
  }
  const execute = ({ text, values: v }: Sql): number | undefined => {
    if (!text.includes('run_invocations')) return undefined
    if (text.includes("'execution_abandoned'")) {
      const [id, rootId, runId, kind, tokens, calls, tools, activeMs, orchestration, token] = v
      const row = rows.get(String(id))
      if (!row) {
        rows.set(String(id), { id, rootRunId: rootId, runId, executorToken: null, kind, state: 'closed_unknown',
          reservedTokens: tokens, reservedCalls: calls, reservedToolCalls: tools, reservedActiveMs: activeMs,
          orchestration, reconcileAfter: null, settledAt: new Date(), closedReason: 'execution_abandoned',
          actualTokens: null, actualCalls: null, actualToolCalls: null, actualActiveMs: null })
        return 1
      }
      if (row.rootRunId !== rootId || row.runId !== runId || row.state !== 'closed_unknown'
        || row.closedReason === 'owner_lease_expired' || row.executorToken === token) return 0
      row.closedReason = 'execution_abandoned'
      return 1
    }
    const [id, runId, token] = v
    if (text.includes('SET reconcile_after')) {
      const row = rows.get(String(id))
      if (!matches(row, id, runId, token) || !live(row!)) return 0
      row!.reconcileAfter = new Date(Date.now() + RUN_INVOCATION_LEASE_MS)
      return 1
    }
    assert(text.includes("SET state = 'closed_unknown'"), 'unmodelled invocation update')
    const row = rows.get(String(id))
    const [, rootId, scopedRunId] = v
    if (!row || row.rootRunId !== rootId || row.runId !== scopedRunId || row.state !== 'reserved'
      || Number(row.reconcileAfter) > Date.now()) return 0
    Object.assign(row, { state: 'closed_unknown', closedReason: 'owner_lease_expired', settledAt: new Date() })
    return 1
  }
  return { rows, query, execute, runInvocation: {
    findMany: async ({ where }: { where: Row }) => [...rows.values()].filter(row =>
      Object.entries(where).every(([key, value]) => value && typeof value === 'object' && 'in' in value
        ? (value.in as unknown[]).includes(row[key]) : row[key] === value)).map(row => structuredClone(row)),
  } }
}
