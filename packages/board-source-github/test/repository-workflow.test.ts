import assert from 'node:assert/strict'
import test from 'node:test'
import { SourceHttpError, type ConnectionContext } from '@nessie/board-sources'
import { createGitHubAdapter } from '../src/adapter.js'
import type { GitHubIssue } from '../src/normalise.js'

const ctx: ConnectionContext = { connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner',
  provider: 'github', externalAccountId: '42', externalTenantId: '',
  credential: { accessToken: 'fixture', scopes: ['repo'] } }
const repo = { kind: 'repository', owner: 'acme', repo: 'app' }
const item = { externalId: 'I_1', externalKey: '#1' }
const fixture = (options: { existingLabel?: boolean; createRace?: boolean; deleteRace?: boolean;
  refuseLabelWrite?: boolean } = {}) => {
  let labelExists = options.existingLabel ?? false
  let issue: GitHubIssue = { id: 1, node_id: 'I_1', number: 1, html_url: 'https://github.com/acme/app/issues/1',
    title: 'Work', body: '', state: 'open', state_reason: null, assignee: null,
    labels: [{ id: 1, name: 'bug' }, { id: 2, name: 'štěně' }],
    created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-02T00:00:00Z' }
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = []
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string; method?: string; body?: string }): Promise<T> => {
      const path = new URL(input.url).pathname
      const method = input.method ?? 'GET'
      const body = JSON.parse(input.body ?? '{}') as Record<string, unknown>
      calls.push({ method, path, body })
      if (path.endsWith('/issues/1') && method === 'PATCH') {
        assert.equal(body.labels, undefined, 'workflow moves never replace unrelated labels')
        issue = { ...issue, state: body.state as 'open' | 'closed',
          state_reason: body.state_reason as GitHubIssue['state_reason'] ?? null }
        return structuredClone(issue) as T
      }
      if (path.endsWith('/issues/1') && method === 'GET') return structuredClone(issue) as T
      if (path.endsWith('/issues/1/labels') && method === 'POST') {
        if (options.refuseLabelWrite) throw new SourceHttpError(500, 'fixture failure')
        issue.labels.push({ id: 3, name: 'in-progress' })
        return issue.labels as T
      }
      if (path.endsWith('/issues/1/labels/in-progress') && method === 'DELETE') {
        issue.labels = issue.labels.filter(label => typeof label === 'string' || label.name !== 'in-progress')
        if (options.deleteRace) throw new SourceHttpError(404, 'already removed')
        return issue.labels as T
      }
      if (path.endsWith('/labels/in-progress') && method === 'GET') {
        if (!labelExists) throw new SourceHttpError(404, 'missing')
        return { id: 3, name: 'in-progress' } as T
      }
      if (path.endsWith('/labels') && method === 'POST') {
        labelExists = true
        if (options.createRace) throw new SourceHttpError(422, 'already exists')
        return { id: 3, name: 'in-progress' } as T
      }
      throw new Error(`Unexpected ${method} ${path}`)
    },
  } })
  return { adapter, calls, issue: () => issue }
}

test('moving into progress creates the missing label once, adds it and preserves other labels', async () => {
  const f = fixture()
  const echo = await f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' })
  assert.equal(echo.stateId, 'open:in_progress')
  assert.deepEqual(echo.labels.map(label => label.label), ['bug', 'štěně', 'in-progress'])
  assert.equal(f.issue().state, 'open')
  await f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' })
  assert.equal(f.calls.filter(call => call.method === 'POST' && call.path.endsWith('/labels')).length, 2)
})

test('existing progress label is reused, and moving to Open removes only that label', async () => {
  const f = fixture({ existingLabel: true })
  await f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' })
  const echo = await f.adapter.applyChange(ctx, repo, item, { stateId: 'open' })
  assert.equal(echo.stateId, 'open')
  assert.deepEqual(echo.labels.map(label => label.label), ['bug', 'štěně'])
  assert.ok(!f.calls.some(call => call.method === 'POST' && call.path === '/repos/acme/app/labels'))
})

test('moving out of progress closes on GitHub, removes the label and supports reopening', async () => {
  const f = fixture()
  await f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' })
  const closed = await f.adapter.applyChange(ctx, repo, item, { stateId: 'closed:completed' })
  assert.equal(f.issue().state, 'closed')
  assert.equal(f.issue().state_reason, 'completed')
  assert.equal(closed.stateId, 'closed:completed')
  assert.ok(!closed.labels.some(label => label.label === 'in-progress'))
  const reopened = await f.adapter.applyChange(ctx, repo, item, { stateId: 'open' })
  assert.equal(f.issue().state, 'open')
  assert.equal(reopened.stateId, 'open')
})

test('label creation and removal races are reconciled with GitHub', async () => {
  const f = fixture({ createRace: true, deleteRace: true })
  assert.equal((await f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' })).stateId,
    'open:in_progress')
  assert.equal((await f.adapter.applyChange(ctx, repo, item, { stateId: 'open' })).stateId, 'open')
})

test('a refused label mutation fails the move, and an unknown state never closes an issue', async () => {
  const f = fixture({ refuseLabelWrite: true })
  await assert.rejects(f.adapter.applyChange(ctx, repo, item, { stateId: 'open:in_progress' }), /Provider answered 500/)
  const before = f.calls.length
  await assert.rejects(f.adapter.applyChange(ctx, repo, item, { stateId: 'unknown' }), /Choose Open/)
  assert.equal(f.calls.length, before)
})
