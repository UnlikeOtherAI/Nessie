import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { feedbackChanges, repositoryFeedbackMessage, retainUnverified } from '../src/run/repository-feedback-changes.js'
import { readRepositoryFeedback } from '../src/run/repository-feedback-read.js'
import type { TicketWriter } from '../src/run/dev-ticket-writer.js'
import { feedbackHost, HEAD, injection, OTHER_HEAD } from './db/repository-feedback-host-fixture.js'

for (const provider of ['forgejo', 'github'] as const) {
  const writer = { id: randomUUID(), taskId: randomUUID(), branch: 'nessie/assignment/one', prNumber: 12, prHead: HEAD,
    intent: { repository: { repositoryId: '987', repository: 'demo/app', publisher: 'publisher', provider,
      host: provider === 'github' ? 'github.com' : 'forge.example', base: 'main' } } } as TicketWriter

  test(`${provider} confirms current pages and preserves an objection when a read is partial`, async () => {
    const host = feedbackHost(writer)
    const baseline = await readRepositoryFeedback(writer, host.request)
    assert.equal(feedbackChanges(baseline, undefined, HEAD, new Date()).count, 0)
    Object.assign(host.state, { review: 'Review from the app', inline: true, comment: injection,
      objection: true, secondPage: true, check: 'failure', queue: true })
    const current = await readRepositoryFeedback(writer, host.request)
    assert.ok(host.calls.some(path => path.includes('/comments?') && path.includes('page=2')))
    assert.equal(current.queue, provider === 'github' ? 'queued' : 'unknown')
    const changes = feedbackChanges(current, baseline, HEAD, new Date())
    assert.deepEqual(changes.bots.map(item => item.id), ['115', '119'])
    assert.ok(changes.human.some(item => item.id === '90'))
    assert.ok(changes.checks.every(check => check.state === 'failed'))
    const message = repositoryFeedbackMessage(writer, current, changes)
    assert.match(message, /original ticket/)
    assert.ok(!JSON.stringify(current).includes(injection) && !message.includes(injection))
    const repeated = await readRepositoryFeedback(writer, host.request)
    assert.equal(feedbackChanges(repeated, current, HEAD, new Date()).count, 0)
    repeated.discussion['review:512'] = { ...current.discussion['review:115']!, id: '512' }
    assert.equal(feedbackChanges(repeated, current, HEAD, new Date()).count, 0)
    host.state.comment = 'An edited objection'
    const edit = await readRepositoryFeedback(writer, host.request)
    assert.deepEqual(feedbackChanges(edit, current, HEAD, new Date()).human.map(item => item.id), ['90'])
    host.state.pull.head.sha = OTHER_HEAD
    host.state.reviewReadFails = true
    const partial = retainUnverified(await readRepositoryFeedback(writer, host.request), edit)
    assert.ok(partial.incomplete.includes('reviews'))
    assert.equal(feedbackChanges(partial, edit, HEAD, new Date()).objections[0]?.id, '116')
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
    assert.ok(feedbackChanges(moved, baseline, HEAD, new Date()).candidate)
    host.state.pull.state = 'closed'
    const closed = await readRepositoryFeedback(writer, host.request)
    assert.equal(closed.state, 'closed')
    assert.equal(closed.mergeCommit, null)
    assert.ok(feedbackChanges(closed, baseline, HEAD, new Date()).candidate)
    const otherWriter = { ...writer, id: randomUUID(), taskId: randomUUID(), prNumber: 14 }
    const other = feedbackHost(otherWriter)
    other.state.pull.state = 'closed'
    other.state.pull.merged = true
    assert.equal((await readRepositoryFeedback(otherWriter, other.request)).state, 'merged')
    assert.equal(closed.state, 'closed')
  })
}
