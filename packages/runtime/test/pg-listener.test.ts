import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Pool } from 'pg'

import { createPgListener } from '../src/pg-listener.js'

// A subscriber waits on notifications alone, so the listener must say when one
// may have been missed: once LISTEN is live after it subscribed, and after
// every reconnect. Each case listens on a channel of its own.

const runIfDatabase = process.env['DATABASE_URL'] ? test : test.skip
const uniqueChannel = (): string => `test_listener_${randomUUID().replaceAll('-', '')}`

const waitFor = async (check: () => boolean, timeoutMs: number): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return true
    await delay(10)
  }
  return check()
}

runIfDatabase('a subscriber hears LISTEN take effect, and again after the connection is lost', async () => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 2 })
  const listener = createPgListener(process.env['DATABASE_URL']!, { onError: () => undefined })
  const channel = uniqueChannel()
  const payloads: string[] = []
  let reconnects = 0
  listener.subscribe(channel, (payload) => payloads.push(payload), { onReconnect: () => { reconnects += 1 } })
  try {
    assert.ok(await waitFor(() => reconnects === 1, 5_000), 'never told the channel was listening')
    await pool.query('SELECT pg_notify($1, $2)', [channel, 'before'])
    assert.ok(await waitFor(() => payloads.includes('before'), 2_000))

    // Kill the listener's backend the way a failover or an idle-connection
    // reaper would. It is the only session listening on this channel.
    const killed = await pool.query(
      'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = $1',
      [`LISTEN ${channel}`],
    )
    assert.equal(killed.rowCount, 1)
    assert.ok(await waitFor(() => reconnects === 2, 10_000), 'the reconnect was not announced to the subscriber')

    await pool.query('SELECT pg_notify($1, $2)', [channel, 'after'])
    assert.ok(await waitFor(() => payloads.includes('after'), 2_000), 'the channel was not listened again')
  } finally {
    await listener.close()
    await pool.end()
  }
})

runIfDatabase('a subscriber that leaves does not stop the channel for the next one', async () => {
  const pool = new Pool({ connectionString: process.env['DATABASE_URL'], max: 2 })
  const listener = createPgListener(process.env['DATABASE_URL']!)
  const channel = uniqueChannel()
  let ready = false
  const first = listener.subscribe(channel, () => undefined, { onReconnect: () => { ready = true } })
  try {
    assert.ok(await waitFor(() => ready, 5_000))
    first()
    const payloads: string[] = []
    let reconnected = false
    // Covered from the moment `subscribe` returns: no new LISTEN, no gap, and
    // so no reconnect to announce.
    listener.subscribe(channel, (payload) => payloads.push(payload), { onReconnect: () => { reconnected = true } })
    await pool.query('SELECT pg_notify($1, $2)', [channel, 'next'])
    assert.ok(await waitFor(() => payloads.includes('next'), 2_000))
    assert.equal(reconnected, false)
  } finally {
    await listener.close()
    await pool.end()
  }
})
