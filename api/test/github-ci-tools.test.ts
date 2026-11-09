import assert from 'node:assert/strict'
import test from 'node:test'
import { GitHubCiQuerySchema } from '@nessie/schemas'
import { readGitHubCi, searchGitHubCiRepositories, type GitHubCiToolCall } from '../src/services/github-ci-tools.js'

const result = (items: unknown[], incomplete_results = false) => ({ isError: false,
  content: [{ type: 'text', text: JSON.stringify({ items, total_count: items.length, incomplete_results }) }] })
const pull = (repository: string, number: number) => ({ number, title: 'Opravit přerušené nahrávání',
  html_url: 'https://github.com/' + repository + '/pull/' + number, updated_at: '2026-11-09T12:00:00.000Z' })

test('queries only explicitly followed repositories and enforces an independent default cap of three', async () => {
  const calls: Record<string, unknown>[] = []
  const call: GitHubCiToolCall = async (name, args) => {
    assert.equal(name, 'search_pull_requests')
    calls.push(args)
    const repository = String(args.query).split(' ')[0]!.slice(5)
    return result(Array.from({ length: 5 }, (_, index) => pull(repository, index + 1)))
  }
  const report = await readGitHubCi(call, GitHubCiQuerySchema.parse({ repositories: ['owner/a', 'owner/b'] }))
  assert.equal(report.pullRequests.length, 6)
  assert.equal(report.incomplete, false)
  assert.deepEqual(calls.map(args => args.query), [
    'repo:owner/a is:open status:failure sort:updated-desc', 'repo:owner/b is:open status:failure sort:updated-desc',
  ])
  assert(calls.every(args => args.perPage === 3))
  calls.length = 0
  await readGitHubCi(call, { repositories: [], perRepository: 3, sort: 'newest' })
  assert.equal(calls.length, 0)
})

test('oldest ordering and configured per-repository limits reach GitHub itself', async () => {
  await readGitHubCi(async (_name, args) => {
    assert.equal(args.query, 'repo:owner/repo is:open status:failure sort:updated-asc')
    assert.equal(args.perPage, 7)
    return result([])
  }, { repositories: ['owner/repo'], perRepository: 7, sort: 'oldest' })
})

test('foreign links, malformed payloads and provider failures never become a clean CI result', async () => {
  const query = { repositories: ['owner/repo'], perRepository: 3, sort: 'newest' as const }
  for (const bad of [result([{ ...pull('owner/repo', 1), html_url: 'https://example.test/pull/1' }]),
    result([pull('other/team', 1)]), { isError: true, content: [] }, { isError: false, content: [] }]) {
    await assert.rejects(readGitHubCi(async () => bad, query))
  }
  const partial = await readGitHubCi(async (_name, args) => {
    if (String(args.query).includes('owner/b')) throw new Error('Connection removed')
    return result([pull('owner/a', 1)], true)
  }, { ...query, repositories: ['owner/a', 'owner/b'] })
  assert.equal(partial.incomplete, true)
  assert.equal(partial.pullRequests.length, 1)
})

test('repository search reads the connected app and reports a bounded search honestly', async () => {
  const found = await searchGitHubCiRepositories(async (name, args) => {
    assert.equal(name, 'search_repositories')
    assert.equal(args.query, 'unlikeotherai')
    return { isError: false, content: [], structuredContent: {
      items: [{ full_name: 'UnlikeOtherAI/Nessie' }], total_count: 70, incomplete_results: false,
    } }
  }, 'unlikeotherai')
  assert.deepEqual(found, { repositories: ['UnlikeOtherAI/Nessie'], incomplete: true })
  assert.equal(GitHubCiQuerySchema.safeParse({ repositories: ['owner/repo is:closed'] }).success, false)
})
