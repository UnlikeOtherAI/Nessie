import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import Fastify from 'fastify'
import { executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { canonicalExecutorPayload, reportExecutorHeartbeat } from '@nessie/executor-manage'
import type { T3LocalBridgeReply, T3LocalBridgeRequest } from '@nessie/schemas'
import { registerDevMachineRoutes } from '../src/routes/dev-machines.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const gz = (value: unknown) => gzipSync(Buffer.from(JSON.stringify(value), 'utf8')).toString('base64url')

dbTest('local T3 session bridge streams bounded history, paginates, loads items and controls sessions without DevEnvironment links', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const app = Fastify()
  let actor = world.adminContext
  const teamId = actor.tenant.teamId!
  const deps = {
    prisma,
    encryptionKeyRing: 'dev-t3-bridge-fixture',
    requireActorContext: () => actor,
    requireUserActor: () => actor.actor.actorType === 'user',
    taskVisibilityFor: () => ({
      accessibleProjectIds: [],
      actorUserId: actor.actor.actorId,
      includePublicProjects: true,
      teamId,
    }),
    personDisplays: { resolve: async () => [{ userId: world.adminId, displayName: 'Fixture owner' }] },
  } as unknown as RouteDeps

  try {
    await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
    const keys = generateKeyPairSync('ed25519')
    const machine = await prisma.executor.update({
      where: { id: world.executorId },
      data: {
        machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
      },
    })
    registerDevMachineRoutes(app, deps)

    // Without an answer from UOA only T3 Code's sessions are offered.
    const features = await app.inject({ url: '/api/v1/executors/dev/features' })
    assert.equal(features.statusCode, 200, features.body)
    assert.deepEqual(features.json().data, { otherSessions: false })

    const envId = randomUUID()
    const threadId = 'thread-local-1'
    const listing = await app.inject({ url: '/api/v1/executors/dev/machines/t3-sessions' })
    assert.equal(listing.statusCode, 200, listing.body)
    assert.equal(listing.json().data[0].enabled, true)
    const feed = await prisma.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId: world.executorId } })
    const snapshot = { environmentId: envId, more: false,
      rows: [{ id: threadId, title: 'Local Factory Plan', running: true, updatedAt: new Date().toISOString() }] }
    let lastBeat = Date.now()
    const heartbeat = (reply?: T3LocalBridgeReply) => {
      lastBeat = Math.max(Date.now(), lastBeat + 1)
      const payload = {
        executorId: world.executorId,
        connectionEpoch: machine.activeConnectionEpoch.toString(),
        observedAt: new Date(lastBeat).toISOString(),
        t3Sessions: { key: feed.key, digest: executorCommandDigest(snapshot), snapshot },
        t3LocalBridge: { ready: true, environmentId: envId, ...(reply ? { reply } : {}) },
      }
      const signature = sign(
        null,
        Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        keys.privateKey,
      ).toString('base64url')
      return reportExecutorHeartbeat(prisma, { ...payload, signature }, new Date(), deps.encryptionKeyRing)
    }

    // Announce bridge ready on heartbeat (no DevEnvironment or T3 Connect host configured).
    const firstBeat = await heartbeat()
    assert.equal(firstBeat.t3LocalBridgeSupported, true)

    const driveBridge = async <T>(
      httpPromise: Promise<T>,
      answer: (req: T3LocalBridgeRequest) => unknown,
      refusal?: { status: number; code: string; error: string },
    ): Promise<T> => {
      const response = Promise.resolve(httpPromise)
      for (let attempt = 0; attempt < 80; attempt++) {
        const beat = await heartbeat()
        const req = beat.t3LocalBridgeRequests?.[0]
        if (req) {
          const payload = answer(req)
          await heartbeat(refusal ? { id: req.id, ok: false, ...refusal }
            : { id: req.id, ok: true, status: 200, payloadGzip: gz(payload) })
          break
        }
        await delay(25)
      }
      return response
    }

    const base = `/api/v1/executors/${world.executorId}/t3-sessions/${threadId}`

    // 1. Bounded snapshot detail read (NO DevEnvironment link!) -> returns items, cursor, providers, canSend=true.
    const detailRes = await driveBridge(
      app.inject({ url: base, method: 'GET' }),
      req => {
        assert.equal(req.operation.kind, 'bounded_snapshot')
        return {
          environmentId: envId,
          providers: [{ provider: 'codex', models: ['gpt-6.3-astra'] }],
          snapshot: {
            snapshotSequence: 42,
            historyCursor: 'cursor-page-1',
            hasMoreHistory: true,
            projection: {
              thread: { id: threadId, title: 'Local Factory Plan', branch: 'main', worktreePath: '/repo' },
              runs: [{ id: 'run-1', status: 'running', ordinal: 1, requestedAt: null, completedAt: null }],
              runtimeRequests: [{ id: 'req-1', kind: 'command', status: 'pending' }],
              visibleTurnItems: [
                {
                  position: 10,
                  visibility: 'local',
                  sourceThreadId: threadId,
                  sourceItemId: 'item-u1',
                  item: {
                    id: 'item-u1', type: 'user_message', text: 'Plan the factory', updatedAt: '2026-12-20T12:00:00Z',
                  },
                },
                {
                  position: 11,
                  visibility: 'local',
                  sourceThreadId: threadId,
                  sourceItemId: 'item-cmd',
                  item: { id: 'item-cmd', type: 'command_execution', input: 'ls', output: '', outputOmitted: true },
                },
              ],
            },
          },
        }
      },
    )
    assert.equal(detailRes.statusCode, 200, detailRes.body)
    const detail = detailRes.json().data
    assert.equal(detail.bridgeReady, true)
    assert.equal(detail.canSend, true)
    assert.equal(detail.historyCursor, 'cursor-page-1')
    assert.equal(detail.hasMoreHistory, true)
    assert.equal(detail.items.length, 2)
    assert.equal(detail.runs[0].id, 'run-1')
    assert.equal(detail.providers[0].provider, 'codex')
    assert.equal(detail.bridgeErrorCode, null)

    // A phone that asks for the model catalogue gets it once, and then only its key until it changes.
    assert.equal(detail.catalogKey, undefined)
    const modelSelection = { instanceId: 'codex', model: 'gpt-6.3-astra', options: [{ id: 'effort', value: 'high' }] }
    const catalog = { providers: [{ instanceId: 'codex', models: [] }], settings: { favorites: [] } }
    const withCatalogue = (held: string) => driveBridge(app.inject({ url: `${base}?catalog=${held}` }), () => ({
      environmentId: envId, providers: [], catalog, catalogKey: 'key-1',
      snapshot: { snapshotSequence: 43, hasMoreHistory: false, projection: {
        thread: { id: threadId, title: 'Local Factory Plan', modelSelection }, visibleTurnItems: [], runtimeRequests: [],
        runs: [{ id: 'run-1', status: 'running', ordinal: 1, startedAt: '2026-12-20T12:00:01Z', modelSelection }],
      } },
    }))
    const asked = (await withCatalogue('')).json().data
    assert.deepEqual(asked.catalog, catalog)
    assert.equal(asked.catalogKey, 'key-1')
    assert.deepEqual(asked.thread.modelSelection, modelSelection)
    assert.deepEqual(asked.runs[0].modelSelection, modelSelection)
    assert.equal(asked.runs[0].startedAt, '2026-12-20T12:00:01Z')
    const held = (await withCatalogue('key-1')).json().data
    assert.equal(held.catalogKey, 'key-1')
    assert.equal(held.catalog, undefined)

    const picked = await driveBridge(
      app.inject({ url: `${base}/model`, method: 'PUT',
        payload: { provider: 'codex', model: 'gpt-6.3-astra', options: [{ id: 'effort', value: 'high' }] } }),
      req => {
        assert.equal(req.operation.kind === 'dispatch' && req.operation.command.type, 'thread.model-selection.set')
        if (req.operation.kind === 'dispatch' && req.operation.command.type === 'thread.model-selection.set') {
          assert.deepEqual(req.operation.command.modelSelection, modelSelection)
        }
        return { sequence: 44 }
      },
    )
    assert.equal(picked.statusCode, 200, picked.body)
    const changes = [{ provider: 'codex', model: 'gpt-6.3-astra', favorite: true }]
    const starred = await driveBridge(
      app.inject({ url: `${base}/favorites`, method: 'POST', payload: { changes } }),
      req => {
        assert.deepEqual(req.operation, { kind: 'favorites', threadId, changes })
        return { saved: true }
      },
    )
    assert.equal(starred.statusCode, 200, starred.body)

    // A computer that cannot read the session says why, by a code a client can word.
    const refusedRes = await driveBridge(app.inject({ url: base, method: 'GET' }), () => null,
      { status: 503, code: 't3_offline', error: 'T3 Code is not running on this computer.' })
    assert.equal(refusedRes.statusCode, 200, refusedRes.body)
    assert.equal(refusedRes.json().data.bridgeReady, false)
    assert.equal(refusedRes.json().data.bridgeErrorCode, 't3_offline')
    assert.equal(refusedRes.json().data.canSend, false)
    const denied = await driveBridge(app.inject({ url: base }), () => null,
      { status: 403, code: 'forbidden', error: 'This session is no longer available.' })
    assert.equal(denied.statusCode, 404, denied.body)

    // 2. Paginated history read -> returns older page and nextCursor.
    const historyRes = await driveBridge(
      app.inject({ url: `${base}/history?cursor=cursor-page-1`, method: 'GET' }),
      req => {
        assert.equal(req.operation.kind, 'history_page')
        if (req.operation.kind === 'history_page') assert.equal(req.operation.cursor, 'cursor-page-1')
        return {
          snapshotSequence: 42,
          nextCursor: null,
          hasMoreHistory: false,
          items: [{
            position: 1,
            visibility: 'local',
            sourceThreadId: threadId,
            sourceItemId: 'item-older',
            item: { id: 'item-older', type: 'assistant_message', text: 'Earlier message' },
          }],
        }
      },
    )
    assert.equal(historyRes.statusCode, 200, historyRes.body)
    assert.equal(historyRes.json().data.items[0].sourceItemId, 'item-older')
    assert.equal(historyRes.json().data.hasMoreHistory, false)
    const work = await driveBridge(
      app.inject({ url: base + '/history?cursor=work%2B1&view=work&throughEntryId=item-cmd' }),
      req => {
        assert.deepEqual(req.operation, { kind: 'history_page', threadId, cursor: 'work+1', view: 'work',
          throughEntryId: 'item-cmd' })
        return { snapshotSequence: 42, nextCursor: null, hasMoreHistory: false, items: [] }
      },
    )
    assert.equal(work.statusCode, 200, work.body)

    // 3. Lazy item fetch -> hydrates omitted body.
    const longItem = 'turn-item:' + 'x'.repeat(240)
    const itemRes = await driveBridge(
      app.inject({ url: `${base}/items?itemId=${encodeURIComponent(longItem)}`, method: 'GET' }),
      req => {
        assert.equal(req.operation.kind, 'turn_item')
        assert.equal(req.operation.itemId, longItem)
        return {
          item: {
            id: longItem, type: 'command_execution', input: 'ls', output: 'README.md\n', outputOmitted: false,
          },
        }
      },
    )
    assert.equal(itemRes.statusCode, 200, itemRes.body)
    assert.equal(itemRes.json().data.item.output, 'README.md\n')

    // 4. Send/steer message -> dispatches message.dispatch directly without DevEnvironment link.
    const sendRes = await driveBridge(
      app.inject({
        url: `${base}/send`,
        method: 'POST',
        payload: {
          message: 'Keep going', provider: 'codex', model: 'gpt-6.3-astra', targetRunId: 'run-1', steer: true,
        },
      }),
      req => {
        assert.equal(req.operation.kind, 'dispatch')
        if (req.operation.kind === 'dispatch') {
          assert.equal(req.operation.command.type, 'message.dispatch')
          assert.deepEqual(req.operation.command.dispatchMode, { type: 'steer_active', targetRunId: 'run-1' })
          assert.deepEqual(req.operation.command.modelSelection, { instanceId: 'codex', model: 'gpt-6.3-astra' })
        }
        return { sequence: 43 }
      },
    )
    assert.equal(sendRes.statusCode, 200, sendRes.body)
    assert.equal(sendRes.json().data.delivered, true)
    const start = await driveBridge(
      app.inject({ url: base + '/send', method: 'POST', payload: { mode: 'start', message: 'Continue' } }),
      req => {
        assert.equal(req.operation.kind, 'dispatch')
        assert.equal(req.operation.command.type, 'message.dispatch')
        assert.deepEqual(req.operation.command.dispatchMode, { type: 'start_immediately' })
        assert.equal(req.operation.command.modelSelection, undefined)
        return { sequence: 44 }
      },
    )
    assert.equal(start.statusCode, 200, start.body)

    const queued = await driveBridge(
      app.inject({ url: base + '/send', method: 'POST',
        payload: { mode: 'queue', message: 'Check the build next', clientActionId: 'queue-test' } }),
      req => {
        assert.equal(req.operation.kind, 'dispatch')
        assert.equal(req.operation.command.type, 'message.dispatch')
        assert.deepEqual(req.operation.command.dispatchMode, { type: 'queue_after_active' })
        assert.equal(req.operation.command.commandId, 'nessie-queue-test')
        return { sequence: 45 }
      },
    )
    assert.equal(queued.statusCode, 200, queued.body)

    // 5. Respond to pending approval & interrupt active run.
    const respondRes = await driveBridge(
      app.inject({
        url: `${base}/respond`,
        method: 'POST',
        payload: { kind: 'respond', requestId: 'req-1', decision: 'accept' },
      }),
      req => {
        assert.equal(req.operation.kind, 'dispatch')
        if (req.operation.kind === 'dispatch') {
          assert.equal(req.operation.command.type, 'runtime-request.respond')
          assert.equal(req.operation.command.decision, 'accept')
        }
        return { sequence: 44 }
      },
    )
    assert.equal(respondRes.statusCode, 200, respondRes.body)
    assert.equal(respondRes.json().data.responded, true)

    const interruptRes = await driveBridge(
      app.inject({ url: `${base}/interrupt`, method: 'POST', payload: { runId: 'run-1' } }),
      req => {
        assert.equal(req.operation.kind, 'dispatch')
        if (req.operation.kind === 'dispatch') {
          assert.equal(req.operation.command.type, 'run.interrupt')
          assert.equal(req.operation.command.runId, 'run-1')
        }
        return { sequence: 45 }
      },
    )
    assert.equal(interruptRes.statusCode, 200, interruptRes.body)
    assert.equal(interruptRes.json().data.interrupted, true)
    const hidden = base.replace(threadId, 'not-listed')
    assert.equal((await app.inject({ url: hidden + '/history?cursor=abc' })).statusCode, 404)
    // While the computer is not answering, nothing says the session is gone: a reader keeps its saved copy.
    const { lastSeenAt } = await prisma.executor.findUniqueOrThrow({ where: { id: world.executorId } })
    await prisma.executor.update({ where: { id: world.executorId }, data: { lastSeenAt: new Date(0) } })
    const asleep = await app.inject({ url: hidden })
    assert.equal(asleep.statusCode, 503, asleep.body)
    assert.equal(asleep.json().error.code, 'COMPUTER_NOT_ANSWERING')
    await prisma.executor.update({ where: { id: world.executorId }, data: { lastSeenAt } })
    const invalid = await app.inject({ url: base + '/inspect', method: 'POST',
      payload: { kind: 'workspace', cwd: '/other' } })
    assert.equal(invalid.statusCode, 400)
    actor = { ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } }
    assert.equal((await app.inject({ url: base })).statusCode, 404)
    actor = world.adminContext
    const disabled = await app.inject({ url: '/api/v1/executors/' + world.executorId + '/t3-sessions',
      method: 'PUT', payload: { enabled: false } })
    assert.equal(disabled.statusCode, 204)
    assert.equal((await heartbeat()).t3LocalBridgeSupported, undefined)
    assert.equal((await app.inject({ url: base })).statusCode, 404)
    assert.equal((await app.inject({ url: base + '/history?cursor=abc' })).statusCode, 503)
    assert.equal(await prisma.executorT3LocalBridgeExchange.count({ where: { executorId: world.executorId } }), 0)
  } finally {
    await app.close()
    await world.cleanup()
    await prisma.$disconnect()
  }
})
