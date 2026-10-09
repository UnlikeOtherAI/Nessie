import assert from 'node:assert/strict'
import test from 'node:test'
import type { ConnectionContext } from '@nessie/board-sources'
import { createLinearAdapter } from '../src/adapter.js'
import type { LinearGraphQl } from '../src/lanes.js'
import { normaliseLinearIssue, type LinearIssue } from '../src/normalise.js'

const ctx: ConnectionContext = { connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner',
  provider: 'linear', externalAccountId: 'account', externalTenantId: 'workspace',
  credential: { accessToken: 'test-only', scopes: [] } }
const page = <T>(nodes: T[], endCursor: string | null = null) =>
  ({ nodes, pageInfo: { hasNextPage: Boolean(endCursor), endCursor } })
const state = (id: string, position: number) => ({ id, position, name: 'In progress', type: 'started' })
const project = (id: string, archivedAt: string | null = null) =>
  ({ id, name: `Project ${id}`, state: 'started', archivedAt })
const issue: LinearIssue = { id: 'old-open', identifier: 'KM-1', title: 'Still open', description: null,
  url: 'https://linear.app/example/issue/KM-1', state: { id: 'state', name: 'Backlog', type: 'backlog' },
  assignee: null, priority: null, dueDate: null, estimate: null, labels: null, archivedAt: null,
  createdAt: '2010-01-01T00:00:00.000Z', updatedAt: '2010-01-01T00:00:00.000Z', project: null }

test('team discovery walks independent state/project cursors, preserving duplicate state names and empty projects', async () => {
  const calls: Record<string, unknown>[] = []
  const answers = [
    { team: { states: page([state('s1', 3)], 'states-1'), projects: page([project('p1')], 'projects-1'),
      members: page([]), labels: page([]) } },
    { team: { states: page([state('s2', 1)]), projects: page([project('p2')], 'projects-2'),
      members: page([]), labels: page([]) } },
    { team: { states: page([state('s1', 3)]), projects: page([project('p3', '2026-01-01')]),
      members: page([]), labels: page([]) } },
    { issueLabels: page([]) },
  ]
  const graphQl: LinearGraphQl = async <T>(_token: string, query: string, variables?: Record<string, unknown>) => {
    calls.push(variables ?? {})
    if (query.includes('TeamDescription')) {
      assert.equal(variables?.teamId, 'KM-team')
      assert.match(query, /projects\(first: 100, after: \$projectsAfter, includeArchived: true\)/)
    }
    return answers.shift() as T
  }
  const found = await createLinearAdapter({ graphQl }).describeContainer(ctx, { teamId: 'KM-team' })
  assert.deepEqual(found.states.map((row) => [row.id, row.name]), [['s2', 'In progress'], ['s1', 'In progress']])
  assert.equal(found.projects?.[0]?.state, 'started')
  assert.deepEqual(found.projects?.map((row) => [row.id, row.archived]), [['p1', false], ['p2', false], ['p3', true]])
  assert.deepEqual(calls[1], { teamId: 'KM-team', statesAfter: 'states-1', projectsAfter: 'projects-1' })
  assert.deepEqual(calls[2], { teamId: 'KM-team', projectsAfter: 'projects-2' })
  assert.equal(answers.length, 0)
})

test('a provider claiming another discovery page without a cursor fails instead of silently truncating', async () => {
  const graphQl: LinearGraphQl = async <T>() => ({ team: { states: page([]),
    projects: { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } },
    members: page([]), labels: page([]) } }) as T
  await assert.rejects(createLinearAdapter({ graphQl }).describeContainer(ctx, { teamId: 'team' }), /cursor/)
})

test('an exact state effect is fenced immediately before mutation and carries the bounded caller signal', async () => {
  const calls: string[] = []
  const controller = new AbortController()
  const graphQl: LinearGraphQl = async <T>(_token: string, query: string,
    variables?: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
    calls.push(query)
    assert.equal(options?.signal, controller.signal)
    assert.deepEqual(variables?.input, { stateId: 'exact-release-id' })
    return { issueUpdate: { success: true, issue: { ...issue,
      state: { id: 'exact-release-id', name: 'Stable release', type: 'completed' } } } } as T
  }
  const adapter = createLinearAdapter({ graphQl })
  let checks = 0
  const result = await adapter.applyChange({ ...ctx, signal: controller.signal }, { teamId: 'KM-team' },
    { externalId: issue.id, externalKey: issue.identifier }, { stateId: 'exact-release-id' }, {
      beforeEffect: async () => { checks += 1; assert.equal(calls.length, 0) },
    })
  assert.equal(result.stateId, 'exact-release-id')
  assert.equal(checks, 1)
  await assert.rejects(adapter.applyChange(ctx, { teamId: 'KM-team' },
    { externalId: issue.id, externalKey: issue.identifier }, { stateId: 'other-id' }, {
      beforeEffect: async () => { throw new Error('Authority revoked') },
    }), /Authority revoked/)
  assert.equal(calls.length, 1, 'refused authority never reaches issueUpdate')
})

test('existing sources rescue old open issues once, retaining team scope and terminal window across pages', async () => {
  const calls: Record<string, unknown>[] = []
  const answers = [{ issues: page([issue], 'next') }, { issues: page([issue]) },
    { comments: page([]) }, { issues: page([]) }]
  const graphQl: LinearGraphQl = async <T>(_token: string, _query: string, variables?: Record<string, unknown>) => {
    calls.push(variables ?? {}); return answers.shift() as T
  }
  const adapter = createLinearAdapter({ graphQl })
  const since = '2026-09-01T00:00:00.000Z'
  const first = await adapter.fetchPage(ctx, { teamId: 'KM-team' }, { phase: 'incremental', since }, { syncWindowDays: 30 })
  const second = await adapter.fetchPage(ctx, { teamId: 'KM-team' }, first.checkpoint, { syncWindowDays: 30 })
  const expected = { team: { id: { eq: 'KM-team' } }, or: [
    { archivedAt: { null: true }, state: { type: { nin: ['completed', 'canceled', 'duplicate'] } } },
    { updatedAt: { gt: since } },
  ] }
  assert.deepEqual(calls[0]?.filter, expected)
  assert.deepEqual(calls[1]?.filter, expected)
  assert.equal(calls[1]?.after, 'next')
  assert.equal(second.checkpoint.since, since, 'old open rescue cannot rewind terminal history')
  assert.equal(second.checkpoint.openIssuesBackfilled, true)
  const comments = await adapter.fetchPage(ctx, { teamId: 'KM-team' }, second.checkpoint, { syncWindowDays: 30 })
  await adapter.fetchPage(ctx, { teamId: 'KM-team' }, comments.checkpoint, { syncWindowDays: 30 })
  assert.deepEqual(calls[3]?.filter, { team: { id: { eq: 'KM-team' } }, updatedAt: { gt: since } })
})

test('Linear project identity is independent of workflow status; canceled and duplicate remain terminal', () => {
  assert.equal(normaliseLinearIssue({ ...issue, project: { id: 'project' } }).externalProjectId, 'project')
  assert.equal(normaliseLinearIssue(issue).externalProjectId, null)
  const unreadProject = { ...issue }
  delete unreadProject.project
  assert.equal(normaliseLinearIssue(unreadProject).externalProjectId, undefined,
    'an absent provider field cannot authorize the unprojected fallback')
  for (const type of ['canceled', 'duplicate']) {
    const terminal = normaliseLinearIssue({ ...issue, state: { id: type, name: type, type } })
    assert.equal(terminal.archived, true)
    assert.equal(terminal.providerArchived, false)
    assert.equal(normaliseLinearIssue({ ...issue, archivedAt: '2026-10-08T00:00:00Z' }).providerArchived, true)
  }
})
