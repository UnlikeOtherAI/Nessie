import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { OutboxDraftSession } from '../src/components/features/comms/outbox/outbox-draft-session'
import type { OutboxItem } from '../src/components/features/comms/outbox/outbox-model'

const item = { id: 'draft', status: 'to_review', canChange: true, revision: 4, message: { body: 'Original' } } as OutboxItem
const refused = () => { throw new Error('Unexpected debounced save') }

describe('Outbox working copies', () => {
  it('reuses the mutation key after a lost acknowledgement and detects an intervening edit on readback', async () => {
    const session = new OutboxDraftSession()
    const keys: string[] = []
    const save = async ({ idempotencyKey }: { idempotencyKey: string }) => {
      keys.push(idempotencyKey)
      if (keys.length === 1) throw new Error('Connection lost')
      return { revision: 6 }
    }
    const local = { body: 'Please confirm' }
    session.change(item, local, save, refused)
    await assert.rejects(session.flush(item, save), /Connection lost/)
    await assert.rejects(session.flush(item, save), /CONFLICT/)
    assert.equal(keys[0], keys[1])
    assert.deepEqual(session.conflict({ ...item, revision: 6 }), local)
  })

  it('retains local words after losing a revision race, including when the reader closes', async () => {
    const session = new OutboxDraftSession()
    const save = async () => { throw Object.assign(new Error('Stale'), { code: 'OUTBOX_REVISION_CONFLICT' }) }
    const local = { body: 'My draft', to: 'a@example.com', cc: 'b@example.com' }
    session.change(item, local, save, refused)
    await assert.rejects(session.flush(item, save), /Stale/)
    await assert.rejects(session.close(item.id, save), /CONFLICT/)
    const latest = { ...item, revision: 5, message: { body: 'Agent rewrite' } }
    assert.deepEqual(session.withDraft(latest), latest)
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
    session.change(item, { body: 'First' }, write, refused)
    const saving = session.flush(item, write)
    session.change(item, { body: 'Second' }, write, refused)
    const closing = session.close(item.id, write)
    acknowledge()
    await Promise.all([saving, closing])
    assert.deepEqual(calls.map(call => [call.expectedRevision, call.message.body]), [[4, 'First'], [5, 'Second']])
    assert.equal(calls[1]?.editSession, calls[0]?.editSession)
    const reopened = { ...item, revision: 6, message: { body: 'Second' } }
    session.change(reopened, { body: 'Third' }, write, refused)
    assert.deepEqual(await session.flush(reopened, write), { message: { body: 'Third' }, revision: 7 })
    assert.notEqual(calls[2]?.editSession, calls[1]?.editSession)
    const remote = { ...item, revision: 8, message: { body: 'Another editor' } }
    assert.deepEqual(session.withDraft(remote), remote)
    assert.deepEqual(await session.flush(remote, write), { message: remote.message, revision: 8 })
  })
})
