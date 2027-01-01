import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { LOCAL_INFERENCE_CHANNEL_PATH, type LocalInferenceRelayFrame } from '@nessie/runtime'

import { createLocalInferenceChannelClient } from './local-inference-channel-client.js'

// Real WebSockets (Node's global client) against a fake API replica that
// speaks just enough RFC 6455 to be one: the upgrade, unmasked text frames
// out, masked text frames in, and a close.

const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

const encodeText = (text: string): Buffer => {
  const payload = Buffer.from(text)
  const header = payload.length < 126
    ? Buffer.from([0x81, payload.length])
    : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff])
  return Buffer.concat([header, payload])
}

const decodeFrame = (buffer: Buffer): { length: number; opcode: number; text: string } | null => {
  if (buffer.length < 2) return null
  const opcode = buffer[0]! & 0x0f
  let length = buffer[1]! & 0x7f
  let offset = 2
  if (length === 126) {
    if (buffer.length < 4) return null
    length = buffer.readUInt16BE(2)
    offset = 4
  }
  const masked = (buffer[1]! & 0x80) !== 0
  const maskOffset = offset
  if (masked) offset += 4
  if (buffer.length < offset + length) return null
  const payload = Buffer.from(buffer.subarray(offset, offset + length))
  if (masked) {
    for (let index = 0; index < payload.length; index += 1) payload[index]! ^= buffer[maskOffset + (index % 4)]!
  }
  return { length: offset + length, opcode, text: payload.toString('utf8') }
}

type Connection = {
  headers: IncomingHttpHeaders; path: string; received: string[]; send(text: string): void; drop(): void
}

const startReplica = async (host = '127.0.0.1', port = 0) => {
  const connections: Connection[] = []
  const sockets = new Set<Duplex>()
  const server = createServer()
  server.on('upgrade', (request, socket) => {
    sockets.add(socket)
    const accept = createHash('sha1').update(`${request.headers['sec-websocket-key']}${WEBSOCKET_GUID}`)
      .digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`)
    const connection: Connection = {
      headers: request.headers, path: request.url ?? '', received: [],
      send: (text) => { socket.write(encodeText(text)) },
      drop: () => { socket.destroy() },
    }
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      for (let frame = decodeFrame(buffer); frame; frame = decodeFrame(buffer)) {
        buffer = buffer.subarray(frame.length)
        if (frame.opcode === 1) connection.received.push(frame.text)
        if (frame.opcode === 8) socket.end()
      }
    })
    socket.on('close', () => sockets.delete(socket))
    socket.on('error', () => undefined)
    connections.push(connection)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.off('error', reject)
      resolve()
    })
  })
  const bound = (server.address() as AddressInfo).port
  return {
    connections,
    host,
    origin: `http://${host.includes(':') ? `[${host}]` : host}:${bound}`,
    port: bound,
    stop: async () => {
      for (const socket of sockets) socket.destroy()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

// A real DNS answer supplies two addresses on the same port. Darwin normally has
// no 127.0.0.2 alias. Use IPv6 loopback there without changing host networking.
const startReplicaPair = async () => {
  const first = await startReplica()
  try {
    const second = await startReplica('127.0.0.2', first.port).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EADDRNOTAVAIL') throw error
      return startReplica('::1', first.port)
    })
    return { first, second }
  } catch (error) {
    await first.stop()
    throw error
  }
}

test('a failed replica bind rejects instead of leaving setup pending', async () => {
  const first = await startReplica()
  try {
    await assert.rejects(startReplica(first.host, first.port), { code: 'EADDRINUSE' })
  } finally {
    await first.stop()
  }
})

const waitFor = async (check: () => boolean, timeoutMs = 3_000): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  while (!check() && Date.now() < deadline) await delay(10)
  return check()
}

const frameMessage = (frame: Omit<LocalInferenceRelayFrame, 'data'> & { text: string }): string => JSON.stringify({
  type: 'frame', attemptId: frame.attemptId, dispatchFence: frame.dispatchFence, sequence: frame.sequence,
  final: frame.final, data: Buffer.from(JSON.stringify({ type: 'output_text.delta', text: frame.text }))
    .toString('base64url'),
})

const secret = 'x'.repeat(40)

test('every replica is told every watch, and the replica holding the host delivers its frames', async () => {
  const replicas = [await startReplica(), await startReplica()]
  const client = createLocalInferenceChannelClient({
    origins: replicas.map((replica) => replica.origin), report: () => undefined, secret,
  })
  try {
    assert.ok(await waitFor(() => replicas.every((replica) => replica.connections.length === 1)))
    for (const replica of replicas) {
      assert.equal(replica.connections[0]!.path, LOCAL_INFERENCE_CHANNEL_PATH)
      assert.equal(replica.connections[0]!.headers.authorization, `Bearer ${secret}`)
    }
    const attemptId = randomUUID()
    const received: LocalInferenceRelayFrame[] = []
    const unwatch = client.watch(attemptId, 1, (frame) => received.push(frame))
    const watch = JSON.stringify({ type: 'watch', attemptId, dispatchFence: 1 })
    assert.ok(await waitFor(() => replicas.every((replica) => replica.connections[0]!.received.includes(watch))))

    const holder = replicas[1]!.connections[0]!
    holder.send(frameMessage({ attemptId, dispatchFence: 2, final: false, sequence: 1, text: 'stale' }))
    holder.send('{"type":"frame","attemptId":"not-a-uuid"}')
    holder.send(frameMessage({ attemptId, dispatchFence: 1, final: true, sequence: 1, text: 'Hello' }))
    assert.ok(await waitFor(() => received.length === 1))
    assert.equal(received[0]!.sequence, 1)
    assert.equal(Buffer.from(received[0]!.data, 'base64url').toString('utf8'),
      JSON.stringify({ type: 'output_text.delta', text: 'Hello' }))

    unwatch()
    const unwatchMessage = JSON.stringify({ type: 'unwatch', attemptId })
    const unwatched = () => replicas.every((replica) => replica.connections[0]!.received.includes(unwatchMessage))
    assert.ok(await waitFor(unwatched))
  } finally {
    client.close()
    for (const replica of replicas) await replica.stop()
  }
})

test('a dropped replica is reopened and told every live watch again', async () => {
  const replica = await startReplica()
  const client = createLocalInferenceChannelClient({ origins: [replica.origin], report: () => undefined, secret })
  try {
    assert.ok(await waitFor(() => replica.connections.length === 1))
    const attemptId = randomUUID()
    const received: LocalInferenceRelayFrame[] = []
    client.watch(attemptId, 1, (frame) => received.push(frame))
    replica.connections[0]!.drop()
    assert.ok(await waitFor(() => replica.connections.length === 2, 5_000), 'the replica was never reopened')
    const watch = JSON.stringify({ type: 'watch', attemptId, dispatchFence: 1 })
    assert.ok(await waitFor(() => replica.connections[1]!.received.includes(watch)), 'the live watch was not re-sent')
    replica.connections[1]!.send(frameMessage({ attemptId, dispatchFence: 1, final: false, sequence: 2, text: 'on' }))
    assert.ok(await waitFor(() => received.length === 1))
  } finally {
    client.close()
    await replica.stop()
  }
})

test('a closed client stops reconnecting', async () => {
  const replica = await startReplica()
  const client = createLocalInferenceChannelClient({ origins: [replica.origin], report: () => undefined, secret })
  try {
    assert.ok(await waitFor(() => replica.connections.length === 1))
    client.close()
    replica.connections[0]!.drop()
    await delay(1_500)
    assert.equal(replica.connections.length, 1)
    assert.throws(() => client.watch(randomUUID(), 1, () => undefined), /closed/)
  } finally {
    await replica.stop()
  }
})

test('an origin is every replica its name resolves to, and a drop resolves it again', async () => {
  const { first, second } = await startReplicaPair()
  let addresses = ['127.0.0.1']
  const client = createLocalInferenceChannelClient({
    origins: [`http://nessie-api:${first.port}`], report: () => undefined, secret,
    resolveAddresses: async (hostname) => {
      assert.equal(hostname, 'nessie-api')
      return addresses
    },
  })
  try {
    assert.ok(await waitFor(() => first.connections.length === 1))
    const attemptId = randomUUID()
    client.watch(attemptId, 1, () => undefined)
    // The swap: a second replica appears behind the name, and the old socket drops.
    addresses = [first.host, second.host]
    first.connections[0]!.drop()
    assert.ok(await waitFor(() => second.connections.length === 1 && first.connections.length === 2, 5_000),
      'the name was not resolved again on reconnect')
    const watch = JSON.stringify({ type: 'watch', attemptId, dispatchFence: 1 })
    assert.ok(await waitFor(() => second.connections[0]!.received.includes(watch)
      && first.connections[1]!.received.includes(watch)))
  } finally {
    client.close()
    await first.stop()
    await second.stop()
  }
})

test('negotiated beats detect half-open replicas and periodic DNS refresh discovers new replicas', async () => {
  const { first, second } = await startReplicaPair()
  let addresses = ['127.0.0.1']
  const client = createLocalInferenceChannelClient({
    origins: [`http://nessie-api:${first.port}`], report: () => undefined, secret,
    dnsRefreshMs: 80, silenceMs: 100,
    resolveAddresses: async () => addresses,
  })
  try {
    assert.ok(await waitFor(() => first.connections.length === 1))
    assert.equal(first.connections[0]!.headers['x-nessie-local-inference-channel-beat'], '1')
    // Announce beat support; silence without beats triggers a reconnect.
    first.connections[0]!.send(JSON.stringify({ type: 'ready', beatSeconds: 15 }))
    assert.ok(await waitFor(() => first.connections.length === 2, 3_000), 'half-open replica reconnected after silence')
    // Add a second replica behind the same hostname without dropping the first.
    addresses = [first.host, second.host]
    assert.ok(
      await waitFor(() => second.connections.length === 1, 3_000),
      'new replica discovered by periodic DNS refresh',
    )
  } finally {
    client.close()
    await first.stop()
    await second.stop()
  }
})
