import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { reconcilePull } from '../src/run/dev-ticket-pull-request.js'
import { digest, withPublisher, type TicketWorkspace } from '../src/run/dev-ticket-workspace.js'
import { pullRequestMarker, type TicketWriter } from '../src/run/dev-ticket-writer.js'

const HEAD = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const scope = { organizationId: randomUUID(), teamId: randomUUID(), projectId: randomUUID() }
const stock: TicketWorkspace = { ...scope, machineId: randomUUID(), environmentId: randomUUID(), revision: randomUUID(),
  t3ProjectId: 'app', providers: [], installed: [], isolation: 'stock',
  repository: { provider: 'github', host: 'github.com', repository: 'studio/app', repositoryId: '987', base: 'main',
    draft: true, publisher: 'dev' } }

async function publishers(t: TestContext, rows: unknown) {
  const folder = await mkdtemp(join(tmpdir(), 'publishers-'))
  const before = process.env.NESSIE_TICKET_PUBLISHERS_FILE
  process.env.NESSIE_TICKET_PUBLISHERS_FILE = join(folder, 'publishers.json')
  t.after(async () => {
    if (before === undefined) delete process.env.NESSIE_TICKET_PUBLISHERS_FILE
    else process.env.NESSIE_TICKET_PUBLISHERS_FILE = before
    await rm(folder, { recursive: true })
  })
  if (rows !== undefined) await writeFile(process.env.NESSIE_TICKET_PUBLISHERS_FILE, JSON.stringify(rows))
}

const row = { ...scope, host: 'github.com', repositoryId: '987', publisherTokenFile: '/run/secrets/app',
  ticketOrigin: 'https://nessie.example' }

test('a stock route gets the token of its own project and repository', async t => {
  await publishers(t, [{ ...row, projectId: randomUUID(), publisherTokenFile: '/run/secrets/other' }, row])
  const bound = digest(stock)
  const ready = await withPublisher(stock)
  assert.equal(ready.publisherTokenFile, row.publisherTokenFile)
  assert.equal(ready.ticketOrigin, row.ticketOrigin)
  // Running sessions are bound to this digest. Adding a token must not end them.
  assert.equal(digest(stock), bound)
  const elsewhere = { ...stock, repository: { ...stock.repository, repositoryId: '988' } }
  assert.equal((await withPublisher(elsewhere)).publisherTokenFile, undefined)
})

test('a missing publisher file means no publisher, and a broken one is an error', async t => {
  await publishers(t, undefined)
  assert.equal(await withPublisher(stock), stock)
  await writeFile(process.env.NESSIE_TICKET_PUBLISHERS_FILE!, '{"token":"wrong shape"}')
  await assert.rejects(withPublisher(stock), /unavailable/)
})

function host(writer: TicketWriter, body: string | null, pushed = true) {
  const repo = { id: 987, full_name: 'client/app' }
  const calls: string[] = []
  return { calls, request: async (path: string, post?: Record<string, unknown>) => {
    calls.push(path)
    assert.equal(post, undefined, 'the session already opened the pull request')
    if (path === '/user') return { login: 'dev' }
    if (path === '/repositories/987') return repo
    if (path.startsWith('/repositories/987/branches/')) {
      return pushed ? { name: writer.branch, commit: { sha: HEAD } } : null
    }
    if (path.startsWith('/repositories/987/pulls?')) {
      assert.equal(new URL('https://fixture.example' + path).searchParams.get('head'), 'client:' + writer.branch)
      return [{ number: 4, head: { ref: writer.branch, repo } }]
    }
    assert.equal(path, '/repositories/987/pulls/4')
    return { number: 4, html_url: 'https://github.com/client/app/pull/4', user: { login: 'dev' }, body, state: 'open',
      base: { ref: 'main', repo, sha: BASE }, head: { ref: writer.branch, repo, sha: HEAD }, draft: true, mergeable: false }
  } }
}

test('publishing links a pull request the session opened, after its repository moved to another owner', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'nessie/ticket/work', prNumber: null, prAttemptAt: null,
    intent: { repository: stock.repository } } as unknown as TicketWriter
  const marker = pullRequestMarker(writer)
  const publish = (body: string | null, route = stock, pullRequestUrl?: string) => reconcilePull(writer, route,
    { sessionId: writer.id, head: HEAD, pullRequestUrl }, host(writer, body).request, async () => assert.fail('No POST'))
  // The agent reads the state from the answer.
  const linked = { number: 4, head: HEAD, pullRequestUrl: 'https://github.com/studio/app/pull/4', state: 'open',
    draft: true, base: BASE, conflicts: 'present' }
  assert.deepEqual(await publish('Adds sign-in.\r\n\r\n' + marker), linked)
  for (const name of ['studio/app', 'client/app']) {
    assert.deepEqual(await publish(marker, stock, 'https://github.com/' + name + '/pull/4'), linked)
  }
  await assert.rejects(publish(marker, stock, 'https://github.com/other/app/pull/4'), /changed/)
  for (const body of [null, 'Adds sign-in.', 'See ' + marker]) {
    await assert.rejects(publish(body), (error: Error) => error.message.endsWith('publish again: ' + marker))
  }
  await assert.rejects(publish(null, { ...stock, isolation: 'dedicated_branch_only' }), /changed/)
  await assert.rejects(reconcilePull(writer, stock, { sessionId: writer.id, head: HEAD },
    host(writer, marker, false).request, async () => assert.fail('No POST')), /ticket\/work is not on the repository host/)
  // A session pushes often, so the agent's commit is often an older one. The answer names the one to publish.
  await assert.rejects(reconcilePull(writer, stock, { sessionId: writer.id, head: BASE },
    host(writer, marker).request, async () => assert.fail('No POST')),
  (error: Error) => error.message.includes('is at ' + HEAD + ' ') && error.message.includes('not at ' + BASE + '.'))
})
