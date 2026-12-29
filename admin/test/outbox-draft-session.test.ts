import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { OutboxDraftSession } from '../src/components/features/comms/outbox/outbox-draft-session'
import { outboxSendAllInput, type OutboxItem } from '../src/facades/comms/outbox-model'

const item = { id: 'draft', status: 'to_review', canChange: true, revision: 4, message: { body: 'Original' } } as OutboxItem
const ready = { ...item, canSend: true, message: { subject: 'Hello', body: 'Original' } }

describe('Outbox working copies', () => {
  it('keeps pending and failed edits out of swipe and batch actions until saved', async () => {
    const session = new OutboxDraftSession()
    const save = async () => { throw new Error('Offline') }
    session.change(ready, { body: 'Unsaved wording' }, save)
    assert.equal(session.forQueue(ready).canSend, false)
    assert.equal(session.forQueue(ready).canChange, false)
    assert.equal(session.withDraft(ready).canChange, true)
    await assert.rejects(session.flush(ready, save), /Offline/)
    assert.equal(session.forQueue(ready).canSend, false)
    const saved = await session.flush(ready, async () => ({ revision: 5 }))
    assert.equal(session.saveProblem(ready.id), undefined)
    assert.equal(session.forQueue({ ...ready, ...saved }).canSend, true)
  })

  it('restores the saved revision and clears its failure without another write after Undo', async () => {
    const session = new OutboxDraftSession()
    const failure = new Error('Offline')
    let writes = 0
    const save = async () => { writes++; throw failure }
    const confirmed = () => outboxSendAllInput([session.forQueue(ready)], { view: 'to_review' })?.confirmed
    session.change(ready, { ...ready.message, subject: 'Edited' }, save)
    await assert.rejects(session.flush(ready, save), /Offline/)
    assert.equal(session.saveProblem(ready.id), failure)
    assert.equal(confirmed(), undefined)
    session.change(session.withDraft(ready), { ...ready.message }, save)
    assert.equal(session.hasUnsaved(), false)
    assert.equal(session.saveProblem(ready.id), undefined)
    assert.deepEqual(confirmed(), [{ id: ready.id, expectedRevision: 4 }])
    assert.equal(session.forQueue(ready).canChange, true)
    await session.close(ready.id, save)
    assert.equal(writes, 1)
  })

  it('does not treat restoring the agent’s words as undoing other unsaved fields', async () => {
    for (const change of [{ to: 'other@example.test' }, { cc: 'copy@example.test' },
      { trackOpens: false }, { senderEndpointId: 'another' }]) {
      const session = new OutboxDraftSession()
      const save = async () => { throw new Error('Offline') }
      session.change(ready, { ...ready.message, ...change, body: 'Changed' }, save)
      await assert.rejects(session.flush(ready, save), /Offline/)
      session.change(session.withDraft(ready), { ...ready.message, ...change }, save)
      assert.equal(session.hasUnsaved(), true)
      assert.equal(session.forQueue(ready).canSend, false)
      await assert.rejects(session.close(ready.id, save), /Offline/)
    }
  })

  it('keeps Undo out of the queue until a write already on the way settles', async () => {
    for (const succeeds of [true, false]) {
      const session = new OutboxDraftSession()
      const revisions: number[] = []
      let release!: () => void
      const held = new Promise<void>(resolve => { release = resolve })
      const write = async ({ expectedRevision }: { expectedRevision: number }) => {
        revisions.push(expectedRevision)
        await held
        if (!succeeds) throw new Error('Offline')
        return { revision: expectedRevision + 1 }
      }
      session.change(ready, { ...ready.message, body: 'Changed' }, write)
      const saving = session.flush(ready, write)
      await Promise.resolve()
      session.change(session.withDraft(ready), { ...ready.message }, write)
      assert.equal(session.forQueue(ready).canSend, false)
      release()
      if (succeeds) await saving
      else await assert.rejects(saving, /Offline/)
      assert.equal(session.hasUnsaved(), succeeds)
      const reverted = await session.flush(ready, write)
      assert.deepEqual(revisions, succeeds ? [4, 5] : [4])
      assert.deepEqual(reverted, { revision: succeeds ? 6 : 4, message: ready.message })
      assert.equal(session.saveProblem(ready.id), undefined)
      assert.equal(session.hasUnsaved(), false)
    }
  })

  it('reuses the mutation key after a lost acknowledgement and detects an intervening edit on readback', async () => {
    const session = new OutboxDraftSession()
    const keys: string[] = []
    const save = async ({ idempotencyKey }: { idempotencyKey: string }) => {
      keys.push(idempotencyKey)
      if (keys.length === 1) throw new Error('Connection lost')
      return { revision: 6 }
    }
    const local = { body: 'Please confirm' }
    session.change(item, local, save)
    await assert.rejects(session.flush(item, save), /Connection lost/)
    await assert.rejects(session.flush(item, save), /CONFLICT/)
    assert.equal(keys[0], keys[1])
    assert.deepEqual(session.conflict({ ...item, revision: 6 }), local)
  })

  it('retains local words after losing a revision race, including when the reader closes', async () => {
    const session = new OutboxDraftSession()
    const save = async () => { throw Object.assign(new Error('Stale'), { code: 'OUTBOX_REVISION_CONFLICT' }) }
    const local = { body: 'My draft', to: 'a@example.com', cc: 'b@example.com' }
    session.change(item, local, save)
    await assert.rejects(session.flush(item, save), /Stale/)
    await assert.rejects(session.close(item.id, save), /CONFLICT/)
    const latest = { ...item, revision: 5, message: { body: 'Agent rewrite' } }
    assert.deepEqual(session.withDraft(latest), latest)
    assert.equal(session.forQueue({ ...latest, canSend: true }).canSend, false)
    assert.deepEqual(session.conflict(latest), local)
    assert.equal(session.canReapply(item), false)
    assert.equal(session.canReapply(latest), true)
    assert.equal(session.canReapply({ ...latest, status: 'sent' }), false)
    await assert.rejects(session.flush(latest, save), /CONFLICT/)
  })

  it('serialises saves that overlap and starts a separate version session on reopening', async () => {
    const session = new OutboxDraftSession()
    const calls: { expectedRevision: number; editSession: string; message: { body: string } }[] = []
    let acknowledge!: () => void
    const first = new Promise<void>(resolve => { acknowledge = resolve })
    const write = async (input: typeof calls[number]) => {
      calls.push(input)
      await first
      return { revision: input.expectedRevision + 1 }
    }
    session.change(item, { body: 'First' }, write)
    const saving = session.flush(item, write)
    session.change(item, { body: 'Second' }, write)
    const closing = session.close(item.id, write)
    acknowledge()
    await Promise.all([saving, closing])
    assert.deepEqual(calls.map(call => [call.expectedRevision, call.message.body]), [[4, 'First'], [5, 'Second']])
    assert.equal(calls[1]?.editSession, calls[0]?.editSession)
    const reopened = { ...item, revision: 6, message: { body: 'Second' } }
    session.change(reopened, { body: 'Third' }, write)
    assert.deepEqual(await session.flush(reopened, write), { message: { body: 'Third' }, revision: 7 })
    assert.notEqual(calls[2]?.editSession, calls[1]?.editSession)
    const remote = { ...item, revision: 8, message: { body: 'Another editor' } }
    assert.deepEqual(session.withDraft(remote), remote)
    assert.deepEqual(await session.flush(remote, write), { message: remote.message, revision: 8 })
  })
})
