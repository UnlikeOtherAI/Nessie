import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import test, { type TestContext } from 'node:test'

import websocket from '@fastify/websocket'
import Fastify from 'fastify'
import type { PgListener, PgListenerHandler } from '@nessie/runtime'
import { EXECUTOR_DAEMON_SOCKET_PATH } from '@nessie/schemas'

import { attachExecutorDaemonSocket, type ExecutorDaemonSocketDeps } from '../src/services/executor-daemon-socket.js'
import {
  EXECUTOR_DAEMON_WAKE_CHANNEL, createExecutorDaemonWakeHub, parseExecutorDaemonWake,
} from '../src/services/executor-daemon-wake.js'

/** A listener a test drives by hand: what a replica's LISTEN hands its hub. */
const manualListener = (): PgListener & { emit: (channel: string, payload: string) => void } => {
  const handlers = new Map<string, Set<PgListenerHandler>>()
  return {
    subscribe(channel, handler) {
      const set = handlers.get(channel) ?? new Set()
      set.add(handler)
      handlers.set(channel, set)
      return () => { set.delete(handler) }
    },
    close: async () => undefined,
    emit: (channel, payload) => { for (const handler of handlers.get(channel) ?? []) handler(payload) },
  }
}

type Frame = Record<string, unknown> & { type: string }

/** One API replica: its own listener, hub and socket route. */
const replica = async (t: TestContext, deps: Partial<ExecutorDaemonSocketDeps> = {}) => {
  const listener = manualListener()
  let reconnect: (() => void) | undefined
  const subscribe = listener.subscribe.bind(listener)
  listener.subscribe = (channel, handler, options) => {
    reconnect = options?.onReconnect
    return subscribe(channel, handler, options)
  }
  const hub = createExecutorDaemonWakeHub({ listener })
  const app = Fastify()
  await app.register(websocket)
  const admitted = new Map<string, bigint>()
  app.get(EXECUTOR_DAEMON_SOCKET_PATH, { websocket: true }, (socket) => {
    attachExecutorDaemonSocket(socket, {
      hub,
      authorize: async (credential) => {
        if (credential.signature !== 'valid') throw new Error('refused')
        admitted.set(credential.executorId, BigInt(credential.connectionEpoch))
        return { executorId: credential.executorId, connectionEpoch: BigInt(credential.connectionEpoch) }
      },
      isCurrent: async () => true,
      ...deps,
    })
  })
  await app.ready()
  t.after(async () => { hub.close(); await app.close() })
  return { app, hub, listener, reconnect: () => reconnect?.() }
}

const open = async (app: Awaited<ReturnType<typeof replica>>['app']) => {
  const socket = await app.injectWS(EXECUTOR_DAEMON_SOCKET_PATH)
  const frames: Frame[] = []
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    socket.on('close', (code: number, reason: Buffer) => {
      // The in-memory transport never ends on its own; a real TCP peer would.
      socket.terminate()
      resolve({ code, reason: reason.toString() })
    })
  })
  socket.on('message', (raw: Buffer) => { frames.push(JSON.parse(raw.toString()) as Frame) })
  const until = async (count: number, timeoutMs = 2_000) => {
    const deadline = Date.now() + timeoutMs
    while (frames.length < count) {
      if (Date.now() > deadline) throw new Error(`expected ${count} frames, saw ${JSON.stringify(frames)}`)
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    return frames
  }
  return { socket, frames, closed, until }
}

const connect = (executorId: string, signature = 'valid', connectionEpoch = '3') => JSON.stringify({
  type: 'connect', executorId, connectionEpoch, observedAt: new Date().toISOString(), signature,
})

const wake = (executorId: string, topics: string[], viewer = false) =>
  JSON.stringify({ executorId, topics, viewer })

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

test('a refused credential closes the socket with 4401 and no ready frame', async (t) => {
  const { app } = await replica(t)
  const daemon = await open(app)
  daemon.socket.send(connect(randomUUID(), 'forged'))
  assert.equal((await daemon.closed).code, 4401)
  assert.deepEqual(daemon.frames, [])
})

test('a socket that never connects is closed with 4401', async (t) => {
  const { app } = await replica(t, { connectTimeoutMs: 30 })
  const daemon = await open(app)
  assert.equal((await daemon.closed).code, 4401)
})

test('anything that is not the connect is refused, and so is a second message', async (t) => {
  const { app } = await replica(t)
  const wrong = await open(app)
  wrong.socket.send(JSON.stringify({ type: 'hello' }))
  assert.equal((await wrong.closed).code, 4401)
  const twice = await open(app)
  twice.socket.send(connect(randomUUID()))
  await twice.until(1)
  twice.socket.send(connect(randomUUID()))
  assert.equal((await twice.closed).code, 1008)
})

test('a wake committed on any replica reaches only the socket of that executor, wherever it is held', async (t) => {
  const left = await replica(t)
  const right = await replica(t)
  // Postgres delivers every NOTIFY to every listening replica.
  const notify = (payload: string) => {
    left.listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, payload)
    right.listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, payload)
  }
  const mine = randomUUID()
  const other = randomUUID()
  const daemon = await open(left.app)
  const stranger = await open(right.app)
  daemon.socket.send(connect(mine))
  stranger.socket.send(connect(other))
  assert.deepEqual(await daemon.until(1), [{ type: 'ready', pollSeconds: 15 }])
  await stranger.until(1)
  notify(wake(mine, ['commands']))
  notify(wake(mine, ['heartbeat']))
  notify(wake(mine, ['session_views']))
  await daemon.until(4)
  assert.deepEqual(daemon.frames.slice(1), [
    { type: 'wake', topics: ['commands'] },
    { type: 'wake', topics: ['heartbeat'] },
    { type: 'wake', topics: ['session_views'] },
  ])
  await pause(30)
  assert.deepEqual(stranger.frames, [{ type: 'ready', pollSeconds: 15 }], 'nothing of another executor arrives')
  notify('not json')
  notify(wake('not-a-uuid', ['commands']))
  notify(JSON.stringify({ executorId: mine, topics: ['unknown_topic'], viewer: false }))
  await pause(30)
  assert.equal(daemon.frames.length, 4, 'a payload this build does not recognise is ignored')
})

test('viewer wakes are coalesced to one a second per socket; other wakes go at once', async (t) => {
  const { app, listener } = await replica(t, { viewerWakeIntervalMs: 200 })
  const executorId = randomUUID()
  const daemon = await open(app)
  daemon.socket.send(connect(executorId))
  await daemon.until(1)
  for (let index = 0; index < 5; index += 1) {
    listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['session_views'], true))
  }
  await daemon.until(2)
  await pause(60)
  assert.equal(daemon.frames.length, 2, 'the first viewer wake goes at once, the rest wait')
  listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['commands']))
  await daemon.until(3)
  assert.deepEqual(daemon.frames[2], { type: 'wake', topics: ['commands'] }, 'a command is never held behind a viewer')
  await daemon.until(4, 1_000)
  assert.deepEqual(daemon.frames[3], { type: 'wake', topics: ['session_views'] }, 'the held viewer wake trails once')
  await pause(250)
  assert.equal(daemon.frames.length, 4)
  // A person's action is a session_views wake too, and answers a viewer waiting behind it.
  listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['session_views'], true))
  listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['session_views'], true))
  listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['session_views']))
  await pause(300)
  assert.deepEqual(daemon.frames.slice(4), [
    { type: 'wake', topics: ['session_views'] },
    { type: 'wake', topics: ['session_views'] },
  ])
})

test('a silent socket beats, and any other frame restarts the wait for the next beat', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const listener = manualListener()
  const hub = createExecutorDaemonWakeHub({ listener })
  const executorId = randomUUID()
  const frames: Frame[] = []
  const socket = Object.assign(new EventEmitter(), {
    bufferedAmount: 0,
    readyState: 1,
    send: (raw: string) => { frames.push(JSON.parse(raw) as Frame) },
  })
  attachExecutorDaemonSocket(socket as unknown as Parameters<typeof attachExecutorDaemonSocket>[0], {
    hub,
    authorize: async () => ({ executorId, connectionEpoch: 3n }),
    isCurrent: async () => true,
    beatIntervalMs: 80,
  })
  t.after(() => { socket.emit('close'); hub.close() })

  t.mock.timers.tick(160)
  assert.deepEqual(frames, [], 'nothing beats before the connect is admitted')
  socket.emit('message', Buffer.from(connect(executorId)), false)
  await Promise.resolve()
  t.mock.timers.tick(80)
  t.mock.timers.tick(80)
  assert.deepEqual(frames, [{ type: 'ready', pollSeconds: 15 }, { type: 'beat' }, { type: 'beat' }])

  t.mock.timers.tick(79)
  listener.emit(EXECUTOR_DAEMON_WAKE_CHANNEL, wake(executorId, ['commands']))
  t.mock.timers.tick(79)
  assert.deepEqual(frames.slice(3), [{ type: 'wake', topics: ['commands'] }])
  t.mock.timers.tick(1)
  assert.deepEqual(frames.slice(3), [{ type: 'wake', topics: ['commands'] }, { type: 'beat' }])
})

test('a newer socket of the same executor replaces the older one on its replica', async (t) => {
  const { app } = await replica(t)
  const executorId = randomUUID()
  const first = await open(app)
  first.socket.send(connect(executorId))
  await first.until(1)
  const second = await open(app)
  second.socket.send(connect(executorId, 'valid', '4'))
  await second.until(1)
  assert.equal((await first.closed).code, 4409)
})

test('a listener reconnect wakes every socket for every topic, and shutdown closes them', async (t) => {
  const { app, hub, reconnect } = await replica(t)
  const daemon = await open(app)
  daemon.socket.send(connect(randomUUID()))
  await daemon.until(1)
  reconnect()
  await daemon.until(2)
  assert.deepEqual(daemon.frames[1], { type: 'wake', topics: ['commands', 'session_views', 'heartbeat'] })
  hub.close()
  assert.equal((await daemon.closed).code, 1001)
})

test('a connection that no longer stands is closed at its next recheck', async (t) => {
  let current = true
  const { app } = await replica(t, { recheckIntervalMs: 20, isCurrent: async () => current })
  const daemon = await open(app)
  daemon.socket.send(connect(randomUUID()))
  await daemon.until(1)
  await pause(60)
  current = false
  assert.equal((await daemon.closed).code, 4401)
})

test('the wake payload parser accepts only what the trigger writes', () => {
  const executorId = randomUUID()
  assert.deepEqual(parseExecutorDaemonWake(wake(executorId, ['commands'])),
    { executorId, topics: ['commands'], viewer: false })
  assert.equal(parseExecutorDaemonWake(JSON.stringify({ executorId, topics: [], viewer: false })), null)
  assert.equal(parseExecutorDaemonWake(JSON.stringify({ executorId, topics: ['commands'] })), null)
  assert.equal(parseExecutorDaemonWake('{'), null)
})
