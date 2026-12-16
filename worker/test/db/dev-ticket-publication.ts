import { randomUUID } from 'node:crypto'
import { digest } from '../../src/run/dev-ticket-workspace.js'
import { reviewTicket } from '../../src/run/dev-ticket-review.js'
import { reviewBlocksDelivery, deliveryReceipt } from '../../src/run/ticket-work-delivery.js'
import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { PublicationRejected, reconcilePublication, publishTicket, reconcilePull, verifiedTransfer } from '../../src/run/dev-ticket-pull-request.js'
import { readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'

function fixtureHost(writer: TicketWriter, route: TicketWorkspace) {
  const github = route.repository.provider === 'github'
  const repo = { id: 987, full_name: 'demo/app' }
  const root = '/repos/demo/app'
  const state = { posts: 0, head: 'a'.repeat(40), branchHead: 'a'.repeat(40), body: '', hidden: true,
    reject: false, repoId: 987, creator: 'ticket-bot', base: 'main' }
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
      if (state.reject) throw new PublicationRejected()
      state.posts++
      state.body = String(post.body)
      throw new Error('response lost after creation')
    }
    if (!github && path === root + '/pulls/main/' + encodeURIComponent(writer.branch)) {
      return state.hidden ? { number: 6, head: { ref: writer.branch, repo: { ...repo, id: 55 } } }
        : { number: 7, head: { ref: writer.branch, repo } }
    }
    if (path.startsWith(root + '/pulls?')) {
      assert.ok(github, 'Forgejo must use direct branch lookup even for a repository with 2500+ PRs')
      return !state.hidden && new URL('https://fixture.example' + path).searchParams.get('page') === '1'
        ? [{ number: 7, head: { ref: writer.branch, repo } }] : []
    }
    assert.equal(path, root + '/pulls/7')
    return { number: 7, html_url: url.replace('demo/app', 'Demo/App'), user: { login: state.creator }, body: state.body,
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
  await db.devTicketWriter.update({ where: { id: writer.id }, data: {
    publication: { phase: 'prepared', head: state.head } } })
  state.reject = true
  await assert.rejects(publish(), PublicationRejected)
  assert.equal((await readWriter(db, writer.id))!.prAttemptAt, null)
  state.reject = false
  await assert.rejects(publish(), /unresolved/)
  await assert.rejects(publish(), /unresolved/)
  assert.equal(state.posts, 1)
  // Replay withdrawal in rollback-only transactions to cover both sides of a lost POST.
  const withdrawal = async (visible: boolean) => {
    const rollback = new Error('rollback withdrawal')
    state.hidden = !visible
    await assert.rejects(db.$transaction(async tx => {
      const where = { id: writer.id }
      await tx.devTicketWriter.update({ where, data: { withdrawnAt: new Date() } })
      const claim = (await readWriter(tx, writer.id))!
      const reconcile = (confirmed = false) => reconcilePublication(tx, claim, async () => [route],
        async () => request, confirmed)
      if (!visible) await assert.rejects(reconcile(), /unresolved/)
      assert.ok(await reconcile(!visible))
      const saved = (await readWriter(tx, writer.id))!
      if (visible) assert.equal(saved.prNumber, 7)
      else assert.equal(saved.prAttemptAt, null)
      assert.equal(state.posts, 1)
      throw rollback
    }), error => error === rollback)
  }
  await withdrawal(false)
  await withdrawal(true)
  for (const change of [{ base: 'other' }, { creator: 'personal' }, { repoId: 1987 }, { body: 'unrelated' },
    { head: 'b'.repeat(40) }]) {
    const before = { ...state }
    Object.assign(state, change)
    await assert.rejects(publish(), /changed/)
    Object.assign(state, before)
  }
  await db.agentTicketWork.update({ where: { id: writer.workId }, data: { deliveryReceipt: {
    deliveryPolicy: { versionId: 'v1', provider: 'codex', model: 'reviewer' } } } })
  const confirmed = await publish(undefined, url.replace('demo/app', 'DEMO/App'))
  let readOnly = false
  const review = async () => reviewTicket(db, (await readWriter(db, writer.id))!, link, state.head, link.runId,
    async () => [route], async () => {}, async input => {
      assert.ok(input.action === 'review')
      assert.equal(input.head, state.head)
      return { binding: digest(input), result: { readOnly, isolated: true, verdict: 'approved', provider: 'codex',
        model: 'reviewer', sessionId: randomUUID(), turn: 1, findings: [], head: state.head } }
    }, async () => request)
  await assert.rejects(review(), /not confirmed/)
  readOnly = true
  const first = await review()
  assert.ok(first.approved)
  const gate = async (id: string) => reviewBlocksDelivery(deliveryReceipt.parse(
    (await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })).deliveryReceipt), id, state.head, 1)
  assert.equal(await gate(first.sessionId), false)
  assert.equal(confirmed.pullRequestUrl, url)
  const before = await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
  assert.equal(before.pullRequestUrl, url)
  state.head = state.branchHead = 'c'.repeat(40)
  await assert.rejects(publish(), /changed/)
  assert.equal((await publish(state.head)).head, state.head)
  assert.equal(await gate(first.sessionId), true)
  assert.equal(deliveryReceipt.parse((await db.agentTicketWork.findUniqueOrThrow({
    where: { id: writer.workId } })).deliveryReceipt).reviewSessionId, undefined)
  const second = await review()
  assert.equal(await gate(second.sessionId), false)
  assert.notEqual(first.sessionId, second.sessionId)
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
