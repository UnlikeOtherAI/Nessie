import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { feedbackChanges, repositoryFeedbackMessage, retainNotifiedFeedback,
  retainUnverified } from '../src/run/repository-feedback-changes.js'
import { mergedTicketEvidence, verifyReleasedMerge } from '../src/run/dev-ticket-merged-evidence.js'
import { readTicketPullRequestDetail } from '../src/run/dev-ticket-pr-read.js'
import { releasedPublication } from '../src/run/dev-ticket-pull-request.js'
import { readRepositoryFeedback } from '../src/run/repository-feedback-read.js'
import { unlinkedPull, type TicketWriter } from '../src/run/dev-ticket-writer.js'
import { feedbackHost, HEAD, injection, OTHER_HEAD } from './db/repository-feedback-host-fixture.js'

for (const provider of ['forgejo', 'github'] as const) {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'nessie/assignment/one', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider,
      host: provider === 'github' ? 'github.com' : 'forge.example', base: 'main' } } } as TicketWriter

  if (provider === 'forgejo') test('an open Forgejo PR never requests a GitHub target tip', async () => {
    const host = feedbackHost(writer)
    const detail = await readTicketPullRequestDetail(writer, host.request)
    assert.equal(detail.state, 'open')
    assert.equal(detail.baseHead, null)
    assert.equal(host.calls.some(path => path.includes('/branches/')), false)
  })

  if (provider === 'github') test('discard merge evidence if the target moves during the read', async () => {
    const host = feedbackHost(writer)
    Object.assign(host.state.pull, { state: 'closed', merged: true })
    host.state.mergeCommit = HEAD
    let reads = 0
    await assert.rejects(mergedTicketEvidence(writer, async (path, body, policy) => {
      if (path === '/repositories/987/branches/main') {
        return { name: 'main', commit: { sha: ++reads === 1 ? HEAD : OTHER_HEAD } }
      }
      return host.request(path, body, policy)
    }), /base changed while checking the merge/)
    assert.equal(reads, 2)
  })

  if (provider === 'github') test('verify merges against the base independently of T3', async () => {
    const host = feedbackHost(writer)
    const tip = 'e'.repeat(40)
    const evidence = (base: string) => mergedTicketEvidence(writer, async (path, body, policy) => {
      if (path.endsWith('/branches/main')) return { name: 'main', commit: { sha: tip } }
      if (path.includes('/compare/')) return { status: 'ahead', base_commit: { sha: HEAD },
        merge_base_commit: { sha: base } }
      return host.request(path, body, policy)
    })
    await assert.rejects(evidence(HEAD), /not confirmed/)
    host.state.pull.state = 'closed'
    host.state.pull.merged = true
    host.state.mergeCommit = HEAD
    assert.deepEqual((await evidence(HEAD)).merges, [{ number: 12, mergeCommit: HEAD, onBase: true }])
    assert.equal((await evidence(OTHER_HEAD)).merges[0]?.onBase, false)
    host.state.pull.body = 'Unrelated PR'
    await assert.rejects(evidence(HEAD), /ownership/)
  })

  if (provider === 'github') test('released PR verifies the final head without transferring reviews or changing the receipt', async () => {
    const ended = { ...writer, releasedAt: new Date(), withdrawnAt: new Date() }
    const host = feedbackHost(ended)
    host.state.pull.head.sha = OTHER_HEAD
    const request: typeof host.request = async (path, body, policy) => path.endsWith('/branches/main')
      ? { name: 'main', commit: { sha: HEAD } } : host.request(path, body, policy)
    const verify = (head: string) => verifyReleasedMerge(ended, request, { head })
    await assert.rejects(verify(OTHER_HEAD), /not confirmed/)
    Object.assign(host.state.pull, { state: 'closed', merged: true })
    host.state.mergeCommit = HEAD
    await assert.rejects(verify(HEAD), /final PR head/)
    const proof = await verify(OTHER_HEAD)
    assert.equal(proof.recordedHead, HEAD)
    assert.equal(proof.prHead, OTHER_HEAD)
    assert.ok(proof.headChanged && proof.readOnly && !proof.launched && !proof.published && !proof.reviewCarried)
    const retry = releasedPublication.parse({ sessionId: writer.id, head: OTHER_HEAD, merged: true,
      pullRequestUrl: 'https://github.com/Transferred/app/pull/12' })
    const transferred = (id: number) => verifyReleasedMerge(ended, async (path, body, policy) =>
      path === '/repositories/987' ? { id, full_name: 'transferred/app' } : request(path, body, policy), retry)
    await assert.rejects(verifyReleasedMerge(ended, request, retry), /No released/)
    await assert.rejects(transferred(1001), /No released/)
    assert.deepEqual(await transferred(987), proof)
    assert.ok(!releasedPublication.safeParse({ ...retry, settlementRef: randomUUID() }).success)
    assert.equal(ended.prHead, HEAD)
    host.state.mergeCommit = 'e'.repeat(40)
    await assert.rejects(verify(OTHER_HEAD), /current base/)
    host.state.pull.body = 'different ticket'
    await assert.rejects(verify(OTHER_HEAD), /ownership/)
    const unlinked = { ...ended, prNumber: null, prHead: null, prAttemptAt: null }
    await assert.rejects(verifyReleasedMerge(unlinked, request, { head: OTHER_HEAD }),
      /No released ticket PR to verify\. For an open unlinked PR.*dev_thread_start/)
    await assert.rejects(
      verifyReleasedMerge({ ...unlinked, prAttemptAt: new Date() }, request, { head: OTHER_HEAD }),
      { message: /^No released ticket PR to verify\.$/ },
    )
    const openPr = [{ number: 43, url: 'https://github.com/demo/app/pull/43', state: 'open' as const }]
    assert.match(unlinkedPull(unlinked, { pullRequests: openPr }) ?? '', /dev_thread_start/)
    assert.doesNotMatch(unlinkedPull(unlinked, { pullRequests: openPr }) ?? '', /dev_thread_publish/)
    assert.equal(unlinkedPull({ ...unlinked, releasedAt: null }, { pullRequests: openPr }), null)
    assert.equal(unlinkedPull({ ...unlinked, prAttemptAt: new Date() }, { pullRequests: openPr }), null)
    assert.equal(unlinkedPull({ ...unlinked, pendingTurn: 'run-1' }, { pullRequests: openPr }), null)
    assert.equal(unlinkedPull(ended, { pullRequests: openPr }), null)
    assert.equal(unlinkedPull(unlinked, { pullRequests: [{ number: 43, url: openPr[0]!.url, state: 'merged' }] }), null)
    assert.match(unlinkedPull({ ...writer, prNumber: null, prHead: null }, { pullRequests: openPr }) ?? '',
      /dev_thread_publish/)
  })

  test(`${provider} confirms current pages and preserves an objection when a read is partial`, async () => {
    const host = feedbackHost(writer)
    const baseline = await readRepositoryFeedback(writer, host.request)
    assert.equal(feedbackChanges(baseline, undefined, new Date()).count, 0)
    Object.assign(host.state, { review: 'Review from the app', inline: true, comment: injection,
      objection: true, secondPage: true, check: 'failure', queue: true })
    const current = await readRepositoryFeedback(writer, host.request)
    assert.ok(host.calls.some(path => path.includes('/comments?') && path.includes('page=2')))
    assert.equal(current.queue, provider === 'github' ? 'queued' : 'unknown')
    const changes = feedbackChanges(current, baseline, new Date())
    assert.deepEqual(changes.bots.map(item => item.id), provider === 'github' ? ['115', '119'] : [])
    if (provider === 'forgejo') assert.ok(changes.human.some(item => item.id === '115'))
    assert.ok(changes.human.some(item => item.id === '90'))
    assert.deepEqual(changes.checks.map(check => [check.id, check.state]),
      (provider === 'github' ? ['108', '109', '110'] : ['108', '110']).map(id => [id, 'failed']))
    const message = repositoryFeedbackMessage(writer, current, changes)
    assert.match(message, /original ticket/)
    assert.ok(!JSON.stringify(current).includes(injection) && !message.includes(injection))
    const repeated = await readRepositoryFeedback(writer, host.request)
    assert.equal(feedbackChanges(repeated, current, new Date()).count, 0)
    if (provider === 'forgejo') {
      host.state.reviewReplay = true
      const replay = await readRepositoryFeedback(writer, host.request)
      assert.ok(replay.discussion['review:512'])
      assert.deepEqual(feedbackChanges(replay, current, new Date()).human.map(item => item.id), ['512'])
      assert.equal(feedbackChanges(current, replay, new Date()).removedDiscussion, 1)
      host.state.reviewReplay = false
      host.state.objectionAgain = true
      const secondObjection = await readRepositoryFeedback(writer, host.request)
      const objections = feedbackChanges(secondObjection, current, new Date())
      assert.deepEqual(objections.human.map(item => item.id), ['517'])
      assert.deepEqual(objections.objections.map(item => item.id), ['517'])
      host.state.objectionAgain = false
    } else {
      repeated.discussion['review:512'] = { ...current.discussion['review:115']!, id: '512' }
      assert.equal(feedbackChanges(repeated, current, new Date()).count, 0)
    }
    host.state.comment = 'An edited objection'
    const edit = await readRepositoryFeedback(writer, host.request)
    assert.deepEqual(feedbackChanges(edit, current, new Date()).human.map(item => item.id), ['90'])
    host.state.pull.head.sha = OTHER_HEAD
    host.state.reviewReadFails = true
    const partial = retainUnverified(await readRepositoryFeedback(writer, host.request), edit)
    assert.ok(partial.incomplete.includes('reviews'))
    assert.equal(feedbackChanges(partial, edit, new Date()).objections[0]?.id, '116')
  })

  test(`${provider} rejects a different writer or repository and keeps closure scoped to one PR`, async () => {
    const host = feedbackHost(writer)
    const baseline = await readRepositoryFeedback(writer, host.request)
    host.state.pull.head.ref = 'unrelated'
    await assert.rejects(readRepositoryFeedback(writer, host.request), /ownership/)
    host.state.pull.head.ref = writer.branch
    host.state.pull.base.repo.id++
    await assert.rejects(readRepositoryFeedback(writer, host.request), /ownership/)
    host.state.pull.base.repo.id--
    host.state.pull.base.sha = OTHER_HEAD
    host.state.pull.mergeable = false
    const moved = await readRepositoryFeedback(writer, host.request)
    assert.equal(moved.conflicts, 'present')
    assert.equal(moved.base, OTHER_HEAD)
    assert.ok(feedbackChanges(moved, baseline, new Date()).candidate)
    host.state.pull.state = 'closed'
    if (provider === 'forgejo') {
      host.state.pull.head.ref = 'refs/pull/12/head'
      host.state.pull.head.label = 'demo:' + writer.branch
    }
    const closed = await readRepositoryFeedback(writer, host.request)
    assert.equal(closed.state, 'closed')
    assert.equal(closed.mergeCommit, null)
    assert.ok(feedbackChanges(closed, baseline, new Date()).candidate)
    const otherWriter = { ...writer, id: randomUUID(), taskId: randomUUID(), prNumber: 14 }
    const other = feedbackHost(otherWriter)
    other.state.pull.state = 'closed'
    other.state.pull.merged = true
    assert.equal((await readRepositoryFeedback(otherWriter, other.request)).state, 'merged')
    assert.equal(closed.state, 'closed')
  })
}

test('a clear conflict and queue refinement is quiet while a verified removal still matters', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/ref', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'github',
      host: 'github.com', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  const clear = await readRepositoryFeedback(writer, host.request)
  const unknown = { ...clear, conflicts: 'unknown', queue: 'unknown' } as const
  assert.equal(feedbackChanges(clear, unknown, new Date()).count, 0)
  const conflictKnown = retainNotifiedFeedback(unknown, { ...clear, conflicts: 'present' })
  const queueKnown = retainNotifiedFeedback(unknown, { ...clear, queue: 'queued' })
  assert.equal(feedbackChanges(clear, conflictKnown, new Date()).count, 1)
  assert.equal(feedbackChanges(clear, queueKnown, new Date()).count, 1)
})

test('large Forgejo review feeds preserve the CI budget and advance inline reads', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/ref', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'forgejo',
      host: 'forge.example', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  Object.assign(host.state, { reviewCount: 120, check: 'failure' })
  const first = await readRepositoryFeedback(writer, host.request)
  assert.deepEqual(Object.values(first.checks).map(check => [check.id, check.state]),
    [['108', 'failed'], ['110', 'failed']])
  assert.ok(first.incomplete.includes('inline'))
  assert.ok(first.discussion['inline:3000'])
  assert.ok(first.forgejoInlineCursor)
  const second = await readRepositoryFeedback(writer, host.request, { inlineCursor: first.forgejoInlineCursor })
  assert.deepEqual(second.checks, first.checks)
  assert.notEqual(second.forgejoInlineCursor, first.forgejoInlineCursor)
  assert.ok(!second.discussion['inline:3000'])
  assert.ok(second.discussion['inline:3024'])
})

test('a capped feed follows next pages and never infers removal from a partial lane', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/ref', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'forgejo',
      host: 'forge.example', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  Object.assign(host.state, { comment: 'Current comment', secondPage: true, pageCap: 2, totalHeader: true })
  const full = await readRepositoryFeedback(writer, host.request)
  assert.ok(full.discussion['comment:90'])
  host.state.morePages = true
  host.state.totalHeader = false
  const partial = await readRepositoryFeedback(writer, host.request)
  assert.ok(partial.incomplete.includes('comments'))
  assert.equal(feedbackChanges(partial, full, new Date()).removedDiscussion, 0)
})

test('the final PR confirmation shares the host read deadline', async t => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/ref', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'github',
      host: 'github.com', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  await assert.rejects(readRepositoryFeedback(writer, async (path, query, options) => {
    const reply = await host.request(path, query, options)
    if (path === '/graphql') deadline.abort(new Error('Host deadline passed'))
    return reply
  }), /Host deadline passed/)
  assert.equal(host.calls.filter(path => path === '/repositories/987/pulls/12').length, 1)
})

test('a provider rate-limit reset stops the remaining reads and reports when to resume', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/ref', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'github',
      host: 'github.com', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  const reset = Math.floor(Date.now() / 1000) + 120
  const backoff: number[] = []
  await assert.rejects(readRepositoryFeedback(writer, async (path, query, options) => {
    const reply = await host.request(path, query, options)
    if (path.includes('/issues/12/comments')) options?.onHeaders?.(new Headers({
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset),
    }))
    return reply
  }, { onRateLimit: until => backoff.push(until.getTime()) }), /paused reads/)
  assert.deepEqual(backoff, [reset * 1000])
  assert.ok(!host.calls.some(path => path.includes('/reviews')))
})

test('clean head/base/draft and non-failure checks stay quiet while conflicts and recoveries wake', async () => {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'ticket/quiet', prNumber: 25, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider: 'github',
      host: 'github.com', base: 'main' } } } as TicketWriter
  const host = feedbackHost(writer)
  const baseline = await readRepositoryFeedback(writer, host.request)
  const selfPush = { ...baseline, head: OTHER_HEAD }
  assert.equal(feedbackChanges(selfPush, baseline, new Date()).count, 0)
  const cleanBaseMove = { ...baseline, base: OTHER_HEAD }
  assert.equal(feedbackChanges(cleanBaseMove, baseline, new Date()).count, 0)
  const draftToggle = { ...baseline, draft: !baseline.draft }
  assert.equal(feedbackChanges(draftToggle, baseline, new Date()).count, 0)
  // Unresolved conflicts across a new push or base move must still wake, even via unknown.
  const firstConflict = { ...baseline, conflicts: 'present' as const }
  const stillConflictingAfterPush = { ...firstConflict, head: OTHER_HEAD }
  assert.equal(feedbackChanges(stillConflictingAfterPush, firstConflict, new Date()).candidate, true)
  const stillConflictingAfterBase = { ...firstConflict, base: OTHER_HEAD }
  assert.equal(feedbackChanges(stillConflictingAfterBase, firstConflict, new Date()).candidate, true)
  const recalculatingAfterPush = retainNotifiedFeedback(
    { ...baseline, head: OTHER_HEAD, conflicts: 'unknown' as const },
    firstConflict,
  )
  assert.equal(recalculatingAfterPush.conflicts, 'unknown')
  assert.equal(feedbackChanges(stillConflictingAfterPush, recalculatingAfterPush, new Date()).candidate, true)
  // Pending-to-passed stays quiet; failed -> pending stays quiet while waking on both recovery and repeat failure.
  const mkCheck = (state: 'pending' | 'passed' | 'failed', id = '1') => ({
    ...baseline,
    checks: { ...baseline.checks, 'action:a': { id, kind: 'action' as const, state } },
  })
  const pendingCheck = mkCheck('pending')
  const passedCheck = mkCheck('passed')
  const failedCheck = mkCheck('failed')
  assert.equal(feedbackChanges(pendingCheck, baseline, new Date()).count, 0)
  assert.equal(feedbackChanges(passedCheck, pendingCheck, new Date()).count, 0)
  assert.equal(feedbackChanges(failedCheck, pendingCheck, new Date()).count, 1)
  assert.equal(feedbackChanges(pendingCheck, failedCheck, new Date()).count, 0)
  const retainedAfterRerun = retainNotifiedFeedback(pendingCheck, failedCheck)
  assert.equal(retainedAfterRerun.checks['action:a']?.state, 'failed')
  assert.equal(retainedAfterRerun.checks['action:a']?.rerun, true)
  assert.equal(feedbackChanges(passedCheck, retainedAfterRerun, new Date()).count, 1)
  assert.equal(feedbackChanges(failedCheck, retainedAfterRerun, new Date()).count, 1)
  assert.equal(feedbackChanges(mkCheck('failed', '2'), retainedAfterRerun, new Date()).count, 1)
  // Direct same-state repost without an intervening pending stays quiet so status reposts cannot loop.
  assert.equal(feedbackChanges(mkCheck('failed', '2'), failedCheck, new Date()).count, 0)
})
