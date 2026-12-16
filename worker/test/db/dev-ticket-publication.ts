import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { publishTicket, reconcilePull, verifiedTransfer } from '../../src/run/dev-ticket-pull-request.js'
import { readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'

function fixtureHost(writer: TicketWriter, route: TicketWorkspace) {
  const github = route.repository.provider === 'github'
  const repo = { id: 987, full_name: 'demo/app' }
  const root = '/repos/demo/app'
  const state = { posts: 0, head: 'a'.repeat(40), branchHead: 'a'.repeat(40), body: '', hidden: true,
    repoId: 987, creator: 'ticket-bot', base: 'main' }
  const url = 'https://' + route.repository.host + '/demo/app/' + (github ? 'pull/' : 'pulls/') + '7'
  const request = async (path: string, post?: Record<string, unknown>) => {
    if (path === '/user') return { login: 'ticket-bot' }
    if (path === root) return repo
    if (path === root + '/branches/' + encodeURIComponent(writer.branch)) {
      return { name: writer.branch, commit: { [github ? 'sha' : 'id']: state.branchHead } }
    }
    if (path === root + '/pulls' && post) {
      assert.equal(post.head, writer.branch)
      assert.equal(post.base, 'main')
      if (github) assert.equal(post.draft, true)
      else assert.match(String(post.title), /^WIP: /)
      state.posts++
      state.body = String(post.body)
      throw new Error('response lost after creation')
    }
    if (path.startsWith(root + '/pulls?')) {
      return !state.hidden && new URL('https://fixture.example' + path).searchParams.get('page') === '1'
        ? [{ number: 7, head: { ref: writer.branch } }] : []
    }
    assert.equal(path, root + '/pulls/7')
    return { number: 7, html_url: url, user: { login: state.creator }, body: state.body,
      state: 'open', base: { repo, ref: state.base },
      head: { repo: { ...repo, id: state.repoId }, ref: writer.branch, sha: state.head } }
  }
  return { request, state, url }
}

export async function checkPublication(db: PrismaClient, writer: TicketWriter, route: TicketWorkspace) {
  const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  const { request, state, url } = fixtureHost(writer, route)
  const publish = async (head = 'a'.repeat(40), pullRequestUrl?: string) => publishTicket(db,
    (await readWriter(db, writer.id))!, link, { sessionId: writer.id, head, pullRequestUrl },
    async () => [route], async () => {}, async () => request)
  await assert.rejects(publish(undefined, url.replace('demo/app', 'demo/other')), /changed/)
  await assert.rejects(publish('b'.repeat(40)), /changed/)
  assert.equal(state.posts, 0)
  await assert.rejects(publish(), /unresolved/)
  await assert.rejects(publish(), /unresolved/)
  assert.equal(state.posts, 1)
  state.hidden = false
  for (const change of [{ base: 'other' }, { creator: 'personal' }, { repoId: 1987 }, { body: 'unrelated' },
    { head: 'b'.repeat(40) }]) {
    const before = { ...state }
    Object.assign(state, change)
    await assert.rejects(publish(), /changed/)
    Object.assign(state, before)
  }
  const confirmed = await publish()
  assert.equal(confirmed.pullRequestUrl, url)
  const before = await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
  assert.equal(before.pullRequestUrl, url)
  state.head = state.branchHead = 'c'.repeat(40)
  await assert.rejects(publish(), /changed/)
  assert.equal((await publish(state.head)).head, state.head)
  assert.equal(state.posts, 1)
  assert.notDeepEqual((await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })).deliveryReceipt,
    before.deliveryReceipt)
  const github: TicketWorkspace = { ...route, repository: { ...route.repository, provider: 'github', host: 'github.com' } }
  const other = fixtureHost(writer, github)
  await assert.rejects(reconcilePull(writer, github, { sessionId: writer.id, head: other.state.head },
    other.request, async () => true), /unresolved/)
  other.state.hidden = false
  assert.equal((await reconcilePull(writer, github, { sessionId: writer.id, head: other.state.head },
    other.request, async () => false)).pullRequestUrl, other.url)
  assert.equal(other.state.posts, 1)
  return async () => {
    const target = { ...route, machineId: '10000000-0000-4000-8000-000000000009' }
    const check = () => verifiedTransfer(db, target, writer.taskId, writer.workId, writer.generation, writer.branch,
      async () => request)
    assert.deepEqual(await check(), { from: writer.id, marker: writer.id, head: state.head, number: 7 })
    state.branchHead = 'd'.repeat(40)
    await assert.rejects(check(), /changed/)
    assert.equal(state.posts, 1)
  }
}
