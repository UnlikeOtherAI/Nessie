import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import test from 'node:test'
import { Pool } from 'pg'

import { createPgListener } from '../src/pg-listener.js'
import { PgRealtimeTransport } from '../src/realtime.js'

const stalledPostgresHandshake = async () => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const connectionString = `postgresql://fixture:fixture@127.0.0.1:${address.port}/fixture`
  const accepted = once(server, 'connection').then(([socket]) => {
    const acceptedSocket = socket as Socket
    // Drain the startup bytes but never answer them, leaving the handshake pending.
    acceptedSocket.resume()
    return acceptedSocket
  })
  const close = async (socket: Socket) => {
    socket.destroy()
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
  return { accepted, close, connectionString }
}

test('pg listener close cancels and awaits a pending database handshake', { timeout: 3_000 }, async () => {
  const fixture = await stalledPostgresHandshake()
  const listener = createPgListener(fixture.connectionString)
  listener.subscribe('lifecycle_wake', () => undefined)
  const socket = await fixture.accepted
  try {
    const socketClosed = once(socket, 'close')
    await listener.close()
    await socketClosed
  } finally {
    await fixture.close(socket)
  }
})

test('realtime transport close cancels a pending LISTEN connection', { timeout: 3_000 }, async () => {
  const fixture = await stalledPostgresHandshake()
  const pool = new Pool({ connectionString: fixture.connectionString })
  const transport = new PgRealtimeTransport(pool, fixture.connectionString)
  const listening = transport.listen(() => undefined)
  void listening.catch(() => undefined)
  const socket = await fixture.accepted
  try {
    const socketClosed = once(socket, 'close')
    await transport.close()
    await assert.rejects(listening)
    await socketClosed
  } finally {
    await fixture.close(socket)
    await pool.end()
  }
})
