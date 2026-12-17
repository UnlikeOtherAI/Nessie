import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConnectionContext, SyncCheckpoint } from '@nessie/board-sources'
import { createGitHubAdapter } from '../src/adapter.js'
import { GITHUB_ISSUE_PAGE_SIZE } from '../src/lanes.js'
import type { GitHubIssue } from '../src/normalise.js'

const ctx: ConnectionContext = {
  connectionId: 'connection', organizationId: 'org', ownerUserId: 'owner',
  provider: 'github', externalAccountId: '42', externalTenantId: '',
  credential: { accessToken: 'fixture', scopes: ['repo'] },
}
function issueIdentities(input: { url: string; body?: unknown }) {
  if (!input.url.endsWith('/graphql') || !String(input.body).includes('IssueRepositories')) return
  const { variables } = JSON.parse(String(input.body)) as { variables: { ids: string[] } }
  return { data: { nodes: variables.ids.map(id => ({ id, repository: { databaseId: 14752 } })) } }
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

test('every page of repository history precedes incremental polling and preserves both clocks', async () => {
  const calls: URL[] = []
  const pages = [
    Array.from({ length: GITHUB_ISSUE_PAGE_SIZE }, (_, i) => oldIssue(i + 1)),
    [{ ...oldIssue(101), state: 'closed', state_reason: 'completed' }, { ...oldIssue(102), pull_request: { url: 'https://github.com/acme/app/pull/102' } }],
    [], [], [],
  ]
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string; body?: unknown }): Promise<T> => {
      const identity = issueIdentities(input)
      if (identity) return identity as T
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
      assert.equal(checkpoint.cursor, 'history-v3:2')
      assert.equal(checkpoint.githubRepositoryImportVersion, undefined)
    }
    if (page === 1) {
      assert.equal(checkpoint.githubRepositoryImportVersion, 3)
      assert.equal(checkpoint.cursor, undefined)
    }
    assert.equal(checkpoint.since, since)
    assert.equal(checkpoint.commentsSince, since)
    assert.equal(result.hasMore, page !== 3)
  }
  assert.equal(mirrored.length, GITHUB_ISSUE_PAGE_SIZE + 1)
  assert.equal(new Set(mirrored).size, GITHUB_ISSUE_PAGE_SIZE + 1)
  assert.equal(calls[0]?.searchParams.get('state'), 'all')
  assert.equal(calls[0]?.searchParams.get('per_page'), '10')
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
    json: async <T>(input: { url: string; body?: unknown }): Promise<T> => {
      const identity = issueIdentities(input)
      if (identity) return identity as T
      request = new URL(input.url)
      return [oldIssue(1)] as T
    },
  } })
  const result = await adapter.fetchPage(ctx, repo,
    { phase: 'incremental', cursor: '3', since, openIssuesBackfilled: true }, { syncWindowDays: 30 })
  assert.equal(request?.searchParams.get('page'), '1')
  assert.equal(request?.searchParams.has('since'), false)
  assert.equal(result.items[0]?.externalId, 'I_1')
  assert.equal(result.items[0]?.repositoryId, '14752')
  assert.equal(result.checkpoint.since, since)
  assert.equal(result.checkpoint.githubRepositoryImportVersion, 3)
})

test('a failed rescue page can retry the same cursor without marking it complete', async () => {
  const checkpoint: SyncCheckpoint = { phase: 'initial', cursor: 'history-v3:2', since }
  const seenPages: string[] = []
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string; body?: unknown }): Promise<T> => {
      const identity = issueIdentities(input)
      if (identity) return identity as T
      seenPages.push(new URL(input.url).searchParams.get('page') ?? '')
      if (seenPages.length === 1) throw new Error('temporary provider failure')
      return [oldIssue(101)] as T
    },
  } })
  await assert.rejects(adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 }),
    /temporary provider failure/)
  assert.equal(checkpoint.githubRepositoryImportVersion, undefined)
  const retried = await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
  assert.deepEqual(seenPages, ['2', '2'])
  assert.equal(retried.items[0]?.externalId, 'I_101')
  assert.equal(retried.checkpoint.githubRepositoryImportVersion, 3)
})


test('old repository mirrors refresh closed states before resuming their saved comment page', async () => {
  const calls: URL[] = []
  const pages = [
    Array.from({ length: GITHUB_ISSUE_PAGE_SIZE }, (_, i) => ({
      ...oldIssue(i + 1), state: 'closed', state_reason: 'not_planned',
    })),
    [], [], [], [],
  ]
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string; body?: unknown }): Promise<T> => {
      const identity = issueIdentities(input)
      if (identity) return identity as T
      calls.push(new URL(input.url))
      assert.ok(pages.length, 'unexpected request')
      return pages.shift() as T
    },
  } })
  let checkpoint: SyncCheckpoint = { phase: 'incremental', since, lane: 'comments',
    commentsSince: since, commentsCursor: '6', ...{ repositoryHistoryBackfilled: true, githubClosedStatesBackfilled: true } }
  const first = await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
  assert.equal(calls[0]?.pathname, '/repos/acme/app/issues')
  assert.equal(calls[0]?.searchParams.has('since'), false)
  assert.ok(first.items.every(item => item.stateId === 'closed:not_planned' && !item.archived))
  assert.equal(first.checkpoint.githubRepositoryImportVersion, undefined)
  checkpoint = first.checkpoint
  for (let i = 0; i < 3; i += 1) {
    const next = await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
    checkpoint = next.checkpoint
    assert.equal(checkpoint.githubRepositoryImportVersion, 3)
    assert.equal(checkpoint.since, since)
    assert.equal(checkpoint.commentsSince, since)
    if (i < 2) assert.equal(checkpoint.commentsCursor, '6')
  }
  assert.equal(calls[1]?.searchParams.get('page'), '2')
  assert.equal(calls[2]?.searchParams.get('since'), since)
  assert.equal(calls[3]?.pathname, '/repos/acme/app/issues/comments')
  assert.equal(calls[3]?.searchParams.get('page'), '6')
  await adapter.fetchPage(ctx, repo, checkpoint, { syncWindowDays: 30 })
  assert.equal(calls[4]?.searchParams.get('since'), since)
})

test('a legacy history cursor restarts the corrected state refresh at page one', async () => {
  let request: URL | undefined
  const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
    json: async <T>(input: { url: string; body?: unknown }): Promise<T> => {
      const identity = issueIdentities(input)
      if (identity) return identity as T
      request = new URL(input.url)
      return [] as T
    },
  } })
  await adapter.fetchPage(ctx, repo, { phase: 'initial', since, cursor: 'history:3' }, { syncWindowDays: 30 })
  assert.equal(request?.searchParams.get('page'), '1')
})

test('optional node identity failure preserves REST sync, webhook and search', { timeout: 5000 }, async () => {
  for (const failure of ['transport', 'graphql']) {
    const adapter = createGitHubAdapter({ clientId: 'id', clientSecret: 'secret', transport: {
      json: async <T>({ url }: { url: string }): Promise<T> => {
        if (url.endsWith('/graphql')) {
          if (failure === 'transport') throw new Error('unavailable')
          return { errors: [{ message: 'unavailable' }] } as T
        }
        const path = new URL(url).pathname
        if (path.endsWith('/comments')) return [] as T
        if (path.endsWith('/1')) return oldIssue(1) as T
        return (path === '/search/issues' ? { items: [oldIssue(1)] } : [oldIssue(1)]) as T
      },
    } })
    const page = await adapter.fetchPage(ctx, repo, { phase: 'initial', since }, { syncWindowDays: 30 })
    for (const items of [page.items, await adapter.fetchItems(ctx, repo, ['1']),
      await adapter.searchItems(ctx, repo, { text: 'issue', limit: 1 })]) {
      assert.deepEqual(items.map(item => [item.externalId, item.repositoryId]), [['I_1', undefined]])
    }
  }
})
