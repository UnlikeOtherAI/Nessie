import { randomUUID } from 'node:crypto'
import { DevT3Client } from '@nessie/mcp-manage'
import { admittedT3Review } from '../../src/run/ticket-work-merged-pr.js'
import { reviewTicket } from '../../src/run/dev-ticket-review.js'
import { reviewBlocksDelivery, deliveryReceipt } from '../../src/run/ticket-work-delivery.js'
import assert from 'node:assert/strict'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { PublicationRejected, reconcilePublication, publishTicket, reconcilePull, verifiedTransfer } from '../../src/run/dev-ticket-pull-request.js'
import { pullRequestMarker, readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import { digest, type TicketWorkspace } from '../../src/run/dev-ticket-workspace.js'
import { accountSample } from './dev-verified-host.js'

function fixtureHost(writer: TicketWriter, route: TicketWorkspace) {
  const github = route.repository.provider === 'github'
  const repo = { id: 987, full_name: 'demo/app' }
  const root = github ? '/repositories/987' : '/repos/demo/app'
  const state = { posts: 0, head: 'a'.repeat(40), branchHead: 'a'.repeat(40), body: '', hidden: true,
    failRead: false, reject: false, repoId: 987, creator: 'ticket-bot', base: 'main',
    prState: 'open' as 'open' | 'closed', merged: false, duplicate: false }
  const url = 'https://' + route.repository.host + '/demo/app/' + (github ? 'pull/' : 'pulls/') + '7'
  const request = async (path: string, post?: Record<string, unknown>) => {
    if (path === '/user') return { login: 'ticket-bot' }
    if (path === root) return repo
    if (path === root + '/branches/' + (github ? encodeURIComponent(writer.branch) : writer.branch)) {
      if (state.failRead) throw new Error('Host read failed')
      return { name: writer.branch, commit: { [github ? 'sha' : 'id']: state.branchHead } }
    }
    if (path === root + '/pulls' && post) {
      assert.equal(post.head, writer.branch)
      assert.equal(post.base, 'main')
      if (github) assert.equal(post.draft, true)
      else assert.match(String(post.title), /^WIP: /)
      if (state.reject) {
        state.failRead = true
        throw new PublicationRejected()
      }
      state.posts++
      state.body = String(post.body)
      throw new Error('response lost after creation')
    }
    if (!github && path === root + '/pulls/main/' + writer.branch) {
      if (state.failRead) throw new Error('Host read failed')
      return state.hidden ? { number: 6, head: { ref: writer.branch, repo: { ...repo, id: 55 } } }
        : { number: 7, head: { ref: writer.branch, repo } }
    }
    if (path.startsWith(root + '/pulls?')) {
      assert.ok(github, 'Forgejo must use direct branch lookup even for a repository with 2500+ PRs')
      if (state.failRead) throw new Error('Host read failed')
      if (state.hidden || new URL('https://fixture.example' + path).searchParams.get('page') !== '1') return []
      return state.duplicate
        ? [{ number: 7, head: { ref: writer.branch, repo } }, { number: 8, head: { ref: writer.branch, repo } }]
        : [{ number: 7, head: { ref: writer.branch, repo } }]
    }
    assert.equal(path, root + '/pulls/7')
    return { number: 7, html_url: url.replace('demo/app', 'Demo/App'), user: { login: state.creator }, body: state.body,
      state: state.prState, merged: state.merged, base: { repo, ref: state.base },
      head: { repo: { ...repo, id: state.repoId }, ref: writer.branch, sha: state.head } }
  }
  return { request, state, url }
}

/** A stock session opens its own pull request and is seldom idle. Linking it never opens another. */
async function checkWorkingSession(db: PrismaClient, writer: TicketWriter, link: DevThreadLink, route: TicketWorkspace,
  state: ReturnType<typeof fixtureHost>['state'], request: ReturnType<typeof fixtureHost>['request']) {
  const input = { sessionId: writer.id, head: state.head }
  const publish = async (on: TicketWorkspace) => publishTicket(db, (await readWriter(db, writer.id))!, link, input,
    async () => [on], async () => {}, async () => request, true)
  await assert.rejects(publish(route), /Wait for the writer/)
  const where = { id: writer.id }
  const { intent } = await db.devTicketWriter.findUniqueOrThrow({ where, select: { intent: true } })
  const stock: TicketWorkspace = { ...route, isolation: 'stock' }
  await db.devTicketWriter.update({ where, data: { intent: { ...intent as object, policy: digest(stock) } } })
  await assert.rejects(publish(stock), /still working/)
  assert.equal((await readWriter(db, writer.id))!.prAttemptAt, null)
  const before = { ...state }
  Object.assign(state, { hidden: false, body: pullRequestMarker(writer) })
  assert.equal((await publish(stock)).number, 7)
  assert.equal((await readWriter(db, writer.id))!.prNumber, 7)
  assert.equal(state.posts, 0)
  Object.assign(state, before)
  await db.devTicketWriter.update({ where, data: { intent: intent as object, prNumber: null, prHead: null } })
  await db.agentTicketWork.update({ where: { id: writer.workId },
    data: { pullRequestUrl: null, lastPrState: null, prSeenAt: null, deliveryReceipt: Prisma.DbNull } })
}

export async function checkPublication(db: PrismaClient, writer: TicketWriter, route: TicketWorkspace,
  ctx: import('../../src/run/tool-types.js').BuiltinToolRuntimeContext) {
  const link = await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })
  const { request, state, url } = fixtureHost(writer, route)
  const publish = async (head = 'a'.repeat(40), pullRequestUrl?: string) => publishTicket(db,
    (await readWriter(db, writer.id))!, link, { sessionId: writer.id, head, pullRequestUrl },
    async () => [route], async () => {}, async () => request)
  await checkWorkingSession(db, writer, link, route, state, request)
  await assert.rejects(publish(undefined, url.replace('demo/app', 'demo/other')), /changed/)
  await assert.rejects(publish('b'.repeat(40)), /changed/)
  assert.equal(state.posts, 0)
  state.reject = true
  await assert.rejects(publish(), /Host read failed/)
  state.failRead = false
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
      const policy = { ...route, revision: randomUUID() }
      const reconcile = () => reconcilePublication(tx, claim, async () => [policy], async () => request)
      if (visible) {
        assert.ok(await reconcilePublication(tx, claim, async () => [], async () => assert.fail('No publisher')))
        assert.ok((await readWriter(tx, writer.id))!.prAttemptAt)
        await tx.devTicketWriter.update({ where, data: { releasedAt: new Date() } })
        state.head = state.branchHead = 'b'.repeat(40)
      }
      state.failRead = true
      await assert.rejects(reconcile(), /Host read failed/)
      state.failRead = false
      assert.ok(await reconcile())
      state.head = state.branchHead = 'a'.repeat(40)
      const saved = (await readWriter(tx, writer.id))!
      if (visible) assert.equal(saved.prNumber, 7)
      else assert.equal(saved.prAttemptAt, null)
      assert.equal(state.posts, 1)
      throw rollback
    }), error => error === rollback)
  }
  await withdrawal(false)
  await withdrawal(true)
  // Self-opened stock PRs have no prAttemptAt: withdrawal reconciles them read-only without blocking release.
  const stockWithdrawal = async (visible: boolean, conflictUrl?: string) => {
    const rollback = new Error('rollback stock withdrawal')
    const savedBody = state.body
    const savedHidden = state.hidden
    state.hidden = !visible
    state.body = pullRequestMarker(writer)
    await assert.rejects(db.$transaction(async tx => {
      await tx.devTicketWriter.update({
        where: { id: writer.id },
        data: { withdrawnAt: new Date(), prNumber: null, prHead: null, prAttemptAt: null, publication: Prisma.DbNull },
      })
      await tx.agentTicketWork.update({
        where: { id: writer.workId },
        data: { pullRequestUrl: conflictUrl ?? null, lastPrState: null, prSeenAt: null },
      })
      const claim = (await readWriter(tx, writer.id))!
      const stockPolicy: TicketWorkspace = { ...route, isolation: 'stock', revision: randomUUID() }
      // Best-effort withdrawal ignores other Computers' routes and never blocks release on route/host failures.
      const otherEnv: TicketWorkspace = { ...stockPolicy, environmentId: randomUUID() }
      assert.ok(await reconcilePublication(tx, claim, async () => [otherEnv], async () => request))
      assert.equal((await readWriter(tx, writer.id))!.prNumber, null)
      assert.ok(await reconcilePublication(tx, claim, async () => { throw new Error('bad publishers file') },
        async () => request))
      assert.ok(await reconcilePublication(tx, claim, async () => [stockPolicy], async () => request))
      const saved = (await readWriter(tx, writer.id))!
      const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
      if (visible && !conflictUrl) {
        assert.equal(saved.prNumber, 7)
        assert.equal(saved.prHead, state.head)
        assert.equal(work.pullRequestUrl, url)
      } else {
        assert.equal(saved.prNumber, null)
        assert.equal(work.pullRequestUrl, conflictUrl ?? null)
      }
      assert.equal(state.posts, 1)
      throw rollback
    }), error => error === rollback)
    state.body = savedBody
    state.hidden = savedHidden
  }
  await stockWithdrawal(false)
  await stockWithdrawal(true)
  await stockWithdrawal(true, url.replace('/7', '/99'))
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
  const placed: unknown[] = []
  let wrong = true
  let key = ''
  let branch = ''
  const launches: string[] = []
  const reviewer = new DevT3Client(async (name, args) => {
    const ok = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
    if (name === 'orchestrator_capabilities') return ok({ providers: ['codex', 'second'].map(providerInstanceId => ({
      providerInstanceId, driverKind: 'codex', models: [{ id: 'reviewer' }], constraints: [], canRunChildTask: true,
    })) })
    if (name === 't3_thread_launch') {
      launches.push((args.modelSelection as { instanceId: string }).instanceId)
      key = String(args.clientRequestId).split('/').at(-1)!
      branch = 'nessie-review/' + key
      assert.match(String(args.title), /^[^:]+: Review [^[]+$/)
      assert.deepEqual(args.workspaceStrategy, { type: 'worktree', branch, baseRef: state.head, startFromOrigin: false })
      return ok({ threadId: 'review-' + key, projectId: 'demo', modelSelection: args.modelSelection,
        runId: 'review-run', status: 'running' })
    }
    if (name === 't3_thread_group') {
      placed.push(args)
      return ok({ sequence: 1 })
    }
    assert.equal(name, 't3_thread_read')
    const now = new Date().toISOString()
    const threadId = 'review-' + key
    const providerInstanceId = launches.at(-1)
    return ok({ thread: { threadId, projectId: 'demo', archived: false, title: 'Review', settled: false,
      status: 'completed', pendingRequestCount: 0, latestRunId: 'review-run', activeRunId: null, branch,
      worktreePath: '/review', providerInstanceId, runtimeMode: 'approval-required', model: 'reviewer',
      updatedAt: now }, recentRuns: [{ runId: 'review-run', providerInstanceId, model: 'reviewer',
        status: 'completed', startedAt: now }], items: [{ runId: 'review-run', status: 'completed',
        sourceThreadId: threadId, itemId: 'answer', type: 'assistant_message', textTruncated: false,
        updatedAt: now, position: 1, title: null, visibility: 'local', text: JSON.stringify({ key,
          head: wrong ? 'e'.repeat(40) : state.head, verdict: 'approved', findings: [] }) }],
      nextPosition: 1, hasMore: false })
  }, async () => {}, async () => [{ name: 't3_thread_group' }])
  const group = { id: 'fixture', name: 'Fixture' }
  const beside = { ...link, groupState: { choice: 'grouped', group } }
  const review = async () => reviewTicket(db, (await readWriter(db, writer.id))!, beside, state.head, link.runId,
    async () => [route], async () => {}, reviewer, async () => request, undefined, true, ctx)
  const readSelection = async () => {
    const row = await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
    return (row.deliveryReceipt as { reviewAccount?: string }).reviewAccount
  }
  const host = { id: route.machineId }
  const env = { id: route.environmentId }
  const previous = await db.executor.findUniqueOrThrow({ where: host, select: {
    monitorCiphertext: true, devMonitorCiphertext: true,
  } })
  const { remoteEnvironmentId } = await db.devEnvironment.findUniqueOrThrow({ where: env })
  const remote = remoteEnvironmentId ?? randomUUID()
  const { data, reading } = accountSample(remote, new Date())
  const allowances = (main: number, other: number) => db.executor.update({ where: host,
    data: data([reading('codex', main), reading('second', other)]) })
  let first: Awaited<ReturnType<typeof review>>
  await db.devEnvironment.update({ where: env, data: { remoteEnvironmentId: remote } })
  try {
    await allowances(0, 0)
    await assert.rejects(review(), /No eligible reviewer account/)
    assert.equal(launches.length, 0)
    assert.equal(await readSelection(), undefined)
    await allowances(12, 73)
    await assert.rejects(review(), /policy changed/)
    const frozen = await readSelection()
    assert.ok(frozen && !['codex', 'second'].includes(frozen))
    await allowances(92, 1)
    wrong = false
    first = await review()
    assert.ok(first.approved)
    assert.equal(await readSelection(), frozen)
    assert.deepEqual(launches, ['second', 'second'])
  } finally {
    await db.devEnvironment.update({ where: env, data: { remoteEnvironmentId } })
    await db.executor.update({ where: host, data: previous })
  }
  assert.deepEqual(placed, [{ threadId: 'review-' + key, action: 'group', group }],
    'a separate reviewer starts in the group of its writer, once')
  assert.deepEqual(await db.devUsageThread.findMany({ where: { taskId: link.taskId, role: 'reviewer' },
    select: { teamId: true, projectId: true, environmentId: true } }),
  [{ teamId: link.teamId, projectId: link.projectId, environmentId: link.environmentId }],
  'a repeated review lists its thread once')
  const result = deliveryReceipt.parse((await db.agentTicketWork.findUniqueOrThrow({
    where: { id: writer.workId } })).deliveryReceipt)
  const scope = { ...writer, reviewer: result.deliveryPolicy }
  assert.ok(await admittedT3Review(db, scope, result))
  assert.ok(!await admittedT3Review(db, { ...scope, taskId: randomUUID() }, result))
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
  assert.ok(!await admittedT3Review(db, scope, result))
  assert.equal(deliveryReceipt.parse((await db.agentTicketWork.findUniqueOrThrow({
    where: { id: writer.workId } })).deliveryReceipt).reviewSessionId, undefined)
  const second = await review()
  assert.equal(launches.at(-1), 'codex', 'a new head permits a fresh account choice')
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
    const handedOver = { from: writer.id, marker: writer.id, head: state.head, number: 7 }
    assert.deepEqual(await check(), handedOver)
    // The next session on the same Computer takes over the pull request too.
    assert.deepEqual(await verifiedTransfer(db, route, writer.taskId, writer.workId, writer.generation, writer.branch,
      async () => request), handedOver)
    // Released stock writers whose session opened a marked PR before archiving can still transfer and backfill.
    const savedWriter = (await readWriter(db, writer.id))!
    const savedWork = await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
    const stockTarget: TicketWorkspace = { ...target, isolation: 'stock' }
    const stockSame: TicketWorkspace = { ...route, isolation: 'stock' }
    const resetUnlinked = async () => {
      await db.devTicketWriter.update({
        where: { id: writer.id },
        data: { prNumber: null, prHead: null, prAttemptAt: null, publication: Prisma.DbNull },
      })
      await db.agentTicketWork.update({
        where: { id: writer.workId },
        data: { pullRequestUrl: null, lastPrState: null, prSeenAt: null },
      })
    }
    const savedBody = state.body
    const savedHidden = state.hidden
    try {
      state.hidden = false
      state.body = pullRequestMarker(writer)
      // Root PrismaClient withdrawal backfill is atomic: succeeds together, and rolls back both on URL conflict.
      await resetUnlinked()
      await db.agentTicketWork.update({ where: { id: writer.workId },
        data: { pullRequestUrl: url.replace('/7', '/99') } })
      const stockSame: TicketWorkspace = { ...route, isolation: 'stock' }
      assert.ok(await reconcilePublication(db, (await readWriter(db, writer.id))!, async () => [stockSame],
        async () => request))
      assert.equal((await readWriter(db, writer.id))!.prNumber, null)
      await resetUnlinked()
      assert.ok(await reconcilePublication(db, (await readWriter(db, writer.id))!, async () => [stockSame],
        async () => request))
      assert.equal((await readWriter(db, writer.id))!.prNumber, 7)
      assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })).pullRequestUrl, url)

      await resetUnlinked()
      assert.deepEqual(await verifiedTransfer(db, stockTarget, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), handedOver)
      const linked = (await readWriter(db, writer.id))!
      assert.equal(linked.prNumber, 7)
      assert.equal(linked.prHead, state.head)
      assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })).pullRequestUrl, url)
      // Same-Computer stock replacement also inherits the self-opened PR so the marker stays intact.
      await resetUnlinked()
      assert.deepEqual(await verifiedTransfer(db, stockSame, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), handedOver)
      // Settled ineligible PR states fail closed across Computers without deadlocking same-Computer replacement.
      const ineligibleCases: Array<{ label: string; patch: Partial<typeof state>; conflictUrl?: string }> = [
        { label: 'unmarked', patch: { body: 'no ticket marker' } },
        { label: 'merged', patch: { prState: 'closed', merged: true } },
        { label: 'closed', patch: { prState: 'closed', merged: false } },
        { label: 'foreign creator', patch: { creator: 'someone-else' } },
        { label: 'wrong base', patch: { base: 'other' } },
        { label: 'conflicting ticket URL', patch: {}, conflictUrl: url.replace('/7', '/99') },
      ]
      for (const item of ineligibleCases) {
        const snapshot = { ...state }
        Object.assign(state, item.patch)
        await resetUnlinked()
        if (item.conflictUrl) {
          await db.agentTicketWork.update({ where: { id: writer.workId }, data: { pullRequestUrl: item.conflictUrl } })
        }
        await assert.rejects(verifiedTransfer(db, stockTarget, writer.taskId, writer.workId, writer.generation,
          writer.branch, async () => request), item.label)
        assert.equal(await verifiedTransfer(db, stockSame, writer.taskId, writer.workId, writer.generation,
          writer.branch, async () => request), undefined, item.label)
        Object.assign(state, snapshot)
      }
      // Duplicate historical PRs on a GitHub branch also stay fail-closed cross-Computer and clear same-Computer.
      const ghRoute: TicketWorkspace = { ...stockSame,
        repository: { ...route.repository, provider: 'github', host: 'github.com' } }
      const ghTarget: TicketWorkspace = { ...ghRoute, machineId: target.machineId }
      const ghFixture = fixtureHost(writer, ghRoute)
      ghFixture.state.hidden = false
      ghFixture.state.duplicate = true
      ghFixture.state.body = pullRequestMarker(writer)
      const savedIntent = (await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id },
        select: { intent: true } })).intent
      await db.devTicketWriter.update({ where: { id: writer.id },
        data: { intent: { ...(savedIntent as object), repository: ghRoute.repository } } })
      try {
        await resetUnlinked()
        await assert.rejects(verifiedTransfer(db, ghTarget, writer.taskId, writer.workId, writer.generation,
          writer.branch, async () => ghFixture.request), /changed/)
        assert.equal(await verifiedTransfer(db, ghRoute, writer.taskId, writer.workId, writer.generation,
          writer.branch, async () => ghFixture.request), undefined)
      } finally {
        await db.devTicketWriter.update({ where: { id: writer.id }, data: { intent: savedIntent as object } })
      }
      // Transient host failures still throw on BOTH same-Computer and cross-Computer.
      await resetUnlinked()
      state.failRead = true
      await assert.rejects(verifiedTransfer(db, stockTarget, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), /Host read failed/)
      await assert.rejects(verifiedTransfer(db, stockSame, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), /Host read failed/)
      state.failRead = false
      // Without any PR on the host, cross-Computer transfer still fails closed and same-Computer returns undefined.
      state.hidden = true
      await assert.rejects(verifiedTransfer(db, stockTarget, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), /changed/)
      assert.equal(await verifiedTransfer(db, stockSame, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => request), undefined)
      // Dedicated isolated routes never discover self-opened PRs.
      state.hidden = false
      state.body = pullRequestMarker(writer)
      await assert.rejects(verifiedTransfer(db, target, writer.taskId, writer.workId, writer.generation,
        writer.branch, async () => assert.fail('dedicated route must not discover stock PRs')), /changed/)
    } finally {
      state.body = savedBody
      state.hidden = savedHidden
      state.failRead = false
      state.prState = 'open'
      state.merged = false
      state.duplicate = false
      await db.devTicketWriter.update({
        where: { id: writer.id },
        data: { prNumber: savedWriter.prNumber, prHead: savedWriter.prHead, prAttemptAt: savedWriter.prAttemptAt },
      })
      await db.agentTicketWork.update({
        where: { id: writer.workId },
        data: {
          pullRequestUrl: savedWork.pullRequestUrl,
          lastPrState: savedWork.lastPrState,
          prSeenAt: savedWork.prSeenAt,
          deliveryReceipt: savedWork.deliveryReceipt ?? Prisma.DbNull,
        },
      })
    }
    state.branchHead = 'd'.repeat(40)
    await assert.rejects(check(), /changed/)
    assert.equal(state.posts, 1)
  }
}
