import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixtureAtRestKeyRing } from '../at-rest-key-ring.fixture.js'
import { initialGoalBudget } from '@nessie/team-admin'
import { currentExecutorToken } from './lifecycle.js'
import { createInvocationFixture, fixtureSql } from './run-invocation.fixture.js'
import { encodeCrashState, decodeCrashState, checkpointPurpose } from './crash-state-codec.js'
import type { LoopResumeState } from '../loop-resume.js'

/** The authorization fixture still must prove its transcript write before progression. */
export const createContextCheckpointFixture = (runId: string) => {
  let state: Awaited<ReturnType<typeof encodeCrashState>> | null = null
  const write = async (value: LoopResumeState) => {
    if (!currentExecutorToken(runId)) return false
    state = await encodeCrashState(value, checkpointPurpose(runId), fixtureAtRestKeyRing)
    const restored = await decodeCrashState(null, state, checkpointPurpose(runId), fixtureAtRestKeyRing)
    assert.deepEqual(restored, JSON.parse(JSON.stringify(value)), 'checkpoint retains the admitted transcript')
    return true
  }
  return { write, writeWithin: (_tx: unknown, value: LoopResumeState) => write(value) }
}

type Row = Record<string, unknown>
type Query = { where?: Row; data?: Row; create?: Row; update?: Row }
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown

/** Stateful isolated no-IdP fixture for the production context/root admission contracts. */
export const createContextAdmissionFixture = (ids: {
  runId: string; agentId: string; userId: string; organizationId: string;
  teamId: string; channelId: string; projectId: string; executorToken?: string
}) => {
  const root: Row = { id: ids.runId, status: 'running', createdAt: new Date(), goalOwnerKind: null,
    goalOwnerId: null, goalBudgetRootRunId: ids.runId, goalBudgetState: initialGoalBudget(),
    contextView: null, contextViewRevision: 0, triggerMessageId: null, executorToken: ids.executorToken ?? null }
  const invocations = createInvocationFixture(root)
  const workers = new Map<string, Row>()
  const evidence = new Map<string, Row>()
  const workerKey = (query: Query): string => String((query.where?.runId_workerKey as Row)?.workerKey)
  const persist = (row: Row, data: Row = {}) => {
    for (const [key, value] of Object.entries(data)) row[key] = key === 'contextView' || key === 'view'
      || key === 'goalBudgetState' ? json(value) : value
    return row
  }
  const sameRun = (query?: Query) => query?.where?.id === undefined || query.where.id === root.id
  const tables = {
    run: {
      findUnique: (query?: Query) => Promise.resolve(sameRun(query) ? root : null),
      findUniqueOrThrow: (query?: Query) => { assert(sameRun(query)); return Promise.resolve(root) },
      update: (query: Query) => { assert(sameRun(query)); return Promise.resolve(persist(root, query.data)) },
      updateMany: (query: Query) => {
        if (!Object.entries(query.where ?? {}).every(([key, value]) => root[key] === value)) {
          return Promise.resolve({ count: 0 })
        }
        persist(root, query.data)
        return Promise.resolve({ count: 1 })
      },
    },
    runWorkerContext: {
      findUnique: (query: Query) => Promise.resolve(workers.get(workerKey(query)) ?? null),
      upsert: (query: Query) => {
        const key = workerKey(query)
        const existing = workers.get(key)
        const row = existing ? persist(existing, query.update) : { revision: 0, viewBytes: 0, crashBytes: 0,
          ...query.create }
        workers.set(key, row)
        return Promise.resolve(row)
      },
      updateMany: (query: Query) => {
        const row = workers.get(String(query.where?.workerKey))
        if (!row || row.revision !== query.where?.revision) return Promise.resolve({ count: 0 })
        persist(row, query.data)
        return Promise.resolve({ count: 1 })
      },
      aggregate: (query: Query) => {
        const omitted = (query.where?.workerKey as Row)?.not
        const rows = [...workers].filter(([key]) => key !== omitted).map(([, row]) => row)
        return Promise.resolve({ _sum: { viewBytes: rows.reduce((sum, row) => sum + Number(row.viewBytes ?? 0), 0),
          crashBytes: rows.reduce((sum, row) => sum + Number(row.crashBytes ?? 0), 0) } })
      },
    },
    runContextEvidence: {
      findUnique: (query: Query) => {
        const key = query.where?.runId_contextKey_contentHash as Row
        return Promise.resolve([...evidence.values()].find(row => row.contextKey === key.contextKey
          && row.contentHash === key.contentHash) ?? null)
      },
      findFirst: (query: Query) => Promise.resolve([...evidence.values()]
        .find(row => Object.entries(query.where ?? {}).every(([key, value]) => row[key] === value)) ?? null),
      create: (query: Query) => {
        const row = { id: randomUUID(), ...query.data }
        evidence.set(row.id, row)
        return Promise.resolve(row)
      },
      update: (query: Query) => {
        const row = evidence.get(String(query.where?.id))
        assert(row)
        return Promise.resolve(persist(row, query.data))
      },
      aggregate: () => Promise.resolve({ _sum: { bytes: [...evidence.values()].reduce((sum, row) =>
        sum + Number(row.bytes), 0),
        metadataBytes: [...evidence.values()].reduce((sum, row) => sum + Number(row.metadataBytes), 0) } }),
    },
    organization: { findUnique: () => Promise.resolve({ id: ids.organizationId, externalOrgId: null }) },
    user: { findUnique: () => Promise.resolve({ id: ids.userId, uoaSub: null }) },
    organizationMember: {
      findFirst: () => Promise.resolve({ id: 'local-membership', role: 'member', deactivatedAt: null }),
      findUnique: () => Promise.resolve({ role: 'member', deactivatedAt: null }),
    },
    channelMember: { findMany: () => Promise.resolve([{ channelId: ids.channelId }]) },
    knowledgeSpace: { findMany: () => Promise.resolve([]) },
    project: { findMany: () => Promise.resolve([{ id: ids.projectId }]) },
    projectMember: { findMany: () => Promise.resolve([{ projectId: ids.projectId }]) },
    teamMember: { findMany: () => Promise.resolve([{ teamId: ids.teamId }]) },
    team: { findFirst: () => Promise.resolve({ id: ids.teamId, projectId: ids.projectId,
      project: { id: ids.projectId, organizationId: ids.organizationId } }) },
    agent: { findMany: () => Promise.resolve([{ id: ids.agentId }]),
      findFirst: () => Promise.resolve({ id: ids.agentId, teamId: ids.teamId, parentAgentId: null,
        bindings: [{ channelId: ids.channelId, channel: { teamId: ids.teamId, projectId: ids.projectId } }],
        knowledgeSpaceMemberships: [] }) },
    runInvocation: invocations.runInvocation,
    $executeRaw: async (...args: unknown[]) => {
      const sql = fixtureSql(args)
      const result = invocations.execute(sql)
      if (result !== undefined) return result
      assert(sql.text.includes('pg_advisory_xact_lock'), 'unmodelled fixture SQL mutation')
      return 1
    },
    $queryRaw: async (...args: unknown[]) => {
      const sql = fixtureSql(args)
      const result = invocations.query(sql)
      if (result !== undefined) return result
      assert(sql.text.includes('SELECT id FROM runs WHERE id ='), 'unmodelled fixture SQL query')
      const [runId, token] = sql.values
      return root.id === runId && root.executorToken === token
        && (!sql.text.includes("status = 'running'") || root.status === 'running') ? [{ id: root.id }] : []
    },
  }
  let tail = Promise.resolve()
  return { ...tables, $transaction: async <T>(work: (tx: typeof tables) => Promise<T>): Promise<T> => {
    const prior = tail
    let release!: () => void
    tail = new Promise<void>(done => { release = done })
    await prior
    const snapshot = structuredClone({ root, workers, evidence, invocations: invocations.rows })
    try { return await work(tables) }
    catch (error) {
      for (const key of Object.keys(root)) delete root[key]
      Object.assign(root, snapshot.root)
      for (const [target, saved] of [[workers, snapshot.workers], [evidence, snapshot.evidence],
        [invocations.rows, snapshot.invocations]] as const) {
        target.clear()
        for (const [key, value] of saved) target.set(key, value)
      }
      throw error
    } finally { release() }
  } }
}
