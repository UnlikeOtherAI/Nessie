import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { TeamScopeError } from '@nessie/db'
import { parseLastRealtimeEventId, parseRealtimeNotification } from '../src/realtime.js'
import { createRealtimeTeamFixture } from './helpers/realtime-team-fixture.js'

test('actual restricted PostgreSQL realtime producer, wire, subscriber and replay isolation', async (t) => {
  const f = await createRealtimeTeamFixture()
  const a = f.products[0]!
  const b = f.products[1]!
  const waitFor = async (predicate: () => boolean): Promise<void> => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (predicate()) return
      await delay(20)
    }
    assert.ok(predicate(), 'The committed notification must arrive on both restricted listeners.')
  }
  const message = (team: typeof a) => ({ messageId: team.message.id, threadId: team.thread.id,
    channelId: team.channel.id, role: 'user' as const, contentPreview: team.message.content })
  try {
    await t.test('unadmitted callers cannot publish, hydrate or replay', async () => {
      await assert.rejects(f.transport.publishWs([{ kind: 'channel', channelId: a.channel.id }], {
        event: 'message.new', data: message(a),
      }), TeamScopeError)
      await assert.rejects(f.transport.resolve({ v: 1, lane: 'thread', eventId: '1',
        organizationId: a.organizationId, teamId: a.teamId }), TeamScopeError)
      await assert.rejects(f.transport.listThreadEvents(a.thread.id), TeamScopeError)
    })
    await t.test('large thread content persists intact; the actual wire is only an exact owner and reference', async () => {
      const content = `${a.message.content}:`.repeat(1000)
      const record = await f.run(0, () => f.transport.publishSse(a.thread.id, 'stream.delta', {
        runId: a.execution.id, content,
      }, { idempotencyKey: 'same-team-thread-key' }))
      await waitFor(() => f.references.some((ref) => ref.eventId === String(record.sequence) && ref.lane === 'thread'))
      for (const wire of f.wires) {
        const ref = parseRealtimeNotification(wire)
        assert.ok(ref)
        assert.deepEqual(Object.keys(ref).sort(), ['eventId', 'lane', 'organizationId', 'teamId', 'v'])
        assert.ok(Buffer.byteLength(wire) < 300)
        assert.equal(wire.includes(a.message.content) || wire.includes(b.message.content), false)
      }
      const reference = f.references.find((ref) => ref.eventId === String(record.sequence) && ref.lane === 'thread')!
      const own = await f.run(0, () => f.transport.resolve(reference))
      assert.ok(own?.kind === 'sse')
      assert.deepEqual(own.data, { runId: a.execution.id, content })
      assert.equal(await f.run(1, () => f.transport.resolve(reference)), null)
      assert.deepEqual((await f.run(1, () => f.transport.listThreadEvents(a.thread.id))).events, [])
    })
    await t.test('equal idempotency keys in sibling teams are independent', async () => {
      const rows = await Promise.all(([0, 1] as const).map((index) => f.run(index, () =>
        f.transport.publishWs([{ kind: 'channel', channelId: f.products[index]!.channel.id }], {
          event: 'message.new', data: message(f.products[index]!), idempotencyKey: 'shared-realtime-key',
        }))))
      assert.equal(rows.length, 2)
      for (const index of [0, 1] as const) {
        const own = f.products[index]!
        const replay = await f.run(index, () => f.transport.listRealtimeEventsAfter({
          afterEventId: 0n, channelIds: [a.channel.id, b.channel.id],
          organizationId: own.organizationId, userId: f.human.id,
        }))
        assert.equal(replay.events.length, 1)
        assert.equal(replay.events[0]!.teamId, own.teamId)
        const siblingSentinel = f.products[index === 0 ? 1 : 0]!.message.content
        assert.equal(JSON.stringify(replay.events[0]!.payload).includes(siblingSentinel), false)
      }
    })
    await t.test('foreign targets and audience scopes refuse before persistence', async () => {
      await assert.rejects(f.run(0, () => f.transport.publishSse(b.thread.id, 'stream.delta', {
        runId: b.execution.id, content: b.message.content,
      })))
      await assert.rejects(f.run(0, () => f.transport.publishWs([{ kind: 'channel', channelId: b.channel.id }], {
        event: 'message.new', data: message(b),
      })))
      await assert.rejects(f.run(0, () => f.transport.publishDocumentEphemeral(b.page.id, b.organizationId,
        'sheet.presence.request', { pageId: b.page.id })))
    })
    await t.test('transient document and thinking rows hydrate under their owner and expire without replay', async () => {
      const before = f.references.length
      await f.run(0, () => f.transport.publishDocumentEphemeral(a.page.id, a.organizationId,
        'sheet.presence.request', { pageId: a.page.id }))
      await f.run(0, () => f.transport.publishSseEphemeral(a.thread.id, 'stream.delta', {
        runId: a.execution.id, content: a.message.content,
      }))
      await waitFor(() => f.references.length >= before + 2)
      const transient = f.references.slice(before)
      assert.equal(transient.length, 2)
      for (const reference of transient) {
        assert.equal(reference.lane, 'event')
        assert.ok(await f.run(0, () => f.transport.resolve(reference)))
        assert.equal(await f.run(1, () => f.transport.resolve(reference)), null)
        await f.fixture.$executeRaw`UPDATE realtime_events SET expires_at=now()-interval '1 second'
          WHERE id=${BigInt(reference.eventId)} AND organization_id=${a.organizationId}::uuid AND team_id=${a.teamId}::uuid`
        assert.equal(await f.run(0, () => f.transport.resolve(reference)), null)
      }
      const replay = await f.run(0, () => f.transport.listRealtimeEventsAfter({
        afterEventId: 0n, channelIds: [a.channel.id], organizationId: a.organizationId, userId: f.human.id,
      }))
      assert.equal(replay.events.length, 1)
    })
    await t.test('concurrent publishes retain committed order within the real team', async () => {
      const before = f.references.length
      const rows = await Promise.all(Array.from({ length: 12 }, (_, n) => f.run(0, () =>
        f.transport.publishSse(a.thread.id, 'stream.delta', { runId: a.execution.id, content: `ordered ${n}` }))))
      await waitFor(() => f.references.length >= before + rows.length)
      const cursors = f.references.slice(before).filter((ref) => ref.lane === 'thread').map((ref) => Number(ref.eventId))
      assert.equal(cursors.length, 12)
      assert.deepEqual(cursors, [...cursors].sort((left, right) => left - right))
    })
    await t.test('old and extended payloads, overflow cursors and wrong owners never become protocol frames', () => {
      const exact = { v: 1, eventId: '1', lane: 'event', organizationId: a.organizationId, teamId: a.teamId }
      assert.equal(parseRealtimeNotification(JSON.stringify({ ...exact, message: message(a) })), null)
      assert.equal(parseRealtimeNotification(JSON.stringify({ ...exact, scopes: [] })), null)
      assert.equal(parseRealtimeNotification(JSON.stringify({ ...exact, teamId: undefined })), null)
      assert.equal(parseRealtimeNotification(JSON.stringify({ ...exact, eventId: '9999999999999999999' })), null)
      assert.equal(parseLastRealtimeEventId('9999999999999999999'), 0n)
      assert.equal(parseLastRealtimeEventId('9223372036854775807'), 9223372036854775807n)
    })
    await t.test('revoked original session cannot read stored content through its still-bounded admission', async () => {
      const scope = await f.admitter.admit(0)
      await f.fixture.authSession.update({ where: { id: f.sessions[0]!.id }, data: { revokedAt: new Date() } })
      const { withAdmittedTeamScope } = await import('@nessie/db')
      await assert.rejects(withAdmittedTeamScope(scope, () => f.transport.listThreadEvents(a.thread.id)))
    })
  } finally { await f.close() }
})
