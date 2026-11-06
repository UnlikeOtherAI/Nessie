import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConnectionContext, SyncCheckpoint } from '@nessie/board-sources'
import { createGitHubAdapter } from '../src/adapter.js'
import type { GitHubIssue } from '../src/normalise.js'

const ctx: ConnectionContext = {
  connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner',
  provider: 'github', externalAccountId: '42', externalTenantId: '',
  credential: { accessToken: 'fixture', scopes: ['repo'] },
}
const repo = { kind: 'repository', owner: 'acme', repo: 'app' }
const since = '2026-10-01T00:00:00.000Z'
const oldIssue = (number: number): GitHubIssue => ({
  id: number, node_id: `I_${number}`, number,
  html_url: `https://github.com/acme/app/issues/${number}`,
  title: `Old issue ${number}`, body: '', state: 'open', state_reason: null,
  assignee: null, labels: [], created_at: '2020-01-01T00:00:00Z',
  updated_at: '2020-01-02T00:00:00Z',
})

test('every page of old open issues precedes bounded history and preserves both clocks', async () => {
  const calls: URL[] = []
  const pages = [
    Array.from({ length: 100 }, (_, i) => oldIssue(i + 1)),
    [oldIssue(101), { ...oldIssue(102), pull_request: { url: 'https://github.com/acme/app/pull/102' } }],
    [], [], [],
  ]
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string }): Promise<T> => {
      calls.push(new URL(input.url))
      assert.ok(pages.length, 'unexpected request')
      return pages.shift() as T
    },
  } })
  let checkpoint: SyncCheckpoint = { phase: 'initial', since, commentsSince: since }
  const mirrored: string[] = []
  for (let page = 0; page < 4; page += 1) {
    const result = await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
    mirrored.push(...result.items.map((item) => item.externalId))
    checkpoint = result.checkpoint
    if (page === 0) {
      assert.equal(checkpoint.cursor, 'open:2')
      assert.equal(checkpoint.openIssuesBackfilled, undefined)
    }
    if (page === 1) {
      assert.equal(checkpoint.openIssuesBackfilled, true)
      assert.equal(checkpoint.cursor, undefined)
    }
    assert.equal(checkpoint.since, since)
    assert.equal(checkpoint.commentsSince, since)
    assert.equal(result.hasMore, page !== 3)
  }
  assert.equal(mirrored.length, 101)
  assert.equal(new Set(mirrored).size, 101)
  assert.equal(calls[0]?.searchParams.get('state'), 'open')
  assert.equal(calls[0]?.searchParams.has('since'), false)
  assert.equal(calls[1]?.searchParams.get('page'), '2')
  assert.equal(calls[2]?.searchParams.get('state'), 'all')
  assert.equal(calls[2]?.searchParams.get('since'), since)
  assert.equal(calls[3]?.pathname, '/repos/acme/app/issues/comments')
  // A later poll must not repeat the rescue after the comment lane completes.
  await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
  assert.equal(calls[4]?.searchParams.get('state'), 'all')
})

test('an existing checkpoint starts the rescue at page one without rewinding recent history', async () => {
  let request: URL | undefined
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string }): Promise<T> => {
      request = new URL(input.url)
      return [oldIssue(1)] as T
    },
  } })
  const result = await adapter.fetchPage(ctx, repo,
    { phase: 'incremental', cursor: '3', since }, { syncWindowDays: 30 })
  assert.equal(request?.searchParams.get('page'), '1')
  assert.equal(request?.searchParams.has('since'), false)
  assert.equal(result.items[0]?.externalId, 'I_1')
  assert.equal(result.checkpoint.since, since)
  assert.equal(result.checkpoint.openIssuesBackfilled, true)
})

test('a failed rescue page can retry the same cursor without marking it complete', async () => {
  const checkpoint: SyncCheckpoint = { phase: 'initial', cursor: 'open:2', since }
  const seenPages: string[] = []
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string }): Promise<T> => {
      seenPages.push(new URL(input.url).searchParams.get('page') ?? '')
      if (seenPages.length === 1) throw new Error('temporary provider failure')
      return [oldIssue(101)] as T
    },
  } })
  await assert.rejects(adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 }),
    /temporary provider failure/)
  assert.equal(checkpoint.openIssuesBackfilled, undefined)
  const retried = await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
  assert.deepEqual(seenPages, ['2', '2'])
  assert.equal(retried.items[0]?.externalId, 'I_101')
  assert.equal(retried.checkpoint.openIssuesBackfilled, true)
})
