import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { canonicalExecutorPayload, reportExecutorHeartbeat } from '@nessie/executor-manage'
import type { T3LocalBridgeReply, T3LocalBridgeRequest, T3LocalSessionRow } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import type { LeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'

const gz = (value: unknown) => gzipSync(Buffer.from(JSON.stringify(value), 'utf8')).toString('base64url')

/**
 * The world's computer as the API sees one that runs T3 Code: it reports by signed heartbeats, sends its session
 * list once somebody asks for it, and answers what the bridge asks. Change `rows` to change the list.
 */
export async function t3BridgeComputer(prisma: PrismaClient, world: LeaseWorld, encryptionKeyRing: string,
  options: { t3ConnectHost?: string } = {}) {
  const keys = generateKeyPairSync('ed25519')
  const machine = await prisma.executor.update({
    where: { id: world.executorId },
    data: { machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url') },
  })
  const environmentId = randomUUID()
  const rows: T3LocalSessionRow[] = []
  let lastBeat = Date.now()

  const heartbeat = async (reply?: T3LocalBridgeReply) => {
    const feed = await prisma.executorT3SessionFeed.findUnique({ where: { executorId: world.executorId } })
    const snapshot = { environmentId, more: false, rows }
    lastBeat = Math.max(Date.now(), lastBeat + 1)
    const payload = {
      executorId: world.executorId,
      connectionEpoch: machine.activeConnectionEpoch.toString(),
      observedAt: new Date(lastBeat).toISOString(),
      ...(options.t3ConnectHost ? { t3ConnectHost: options.t3ConnectHost } : {}),
      ...(feed ? { t3Sessions: { key: feed.key, digest: executorCommandDigest(snapshot), snapshot } } : {}),
      t3LocalBridge: { ready: true, environmentId, ...(reply ? { reply } : {}) },
    }
    const signature = sign(
      null,
      Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
      keys.privateKey,
    ).toString('base64url')
    return reportExecutorHeartbeat(prisma, { ...payload, signature }, new Date(), encryptionKeyRing)
  }

  /** Keep the computer reporting until the call settles, answering every bridge request it makes. */
  const answering = async <T>(call: Promise<T>, answer: (request: T3LocalBridgeRequest) => unknown,
    refusal?: { status: number; code: string; error: string }): Promise<T> => {
    let settled = false
    const outcome = Promise.resolve(call).finally(() => { settled = true })
    // A failed assertion in `answer` must surface instead of the call's own timeout.
    outcome.catch(() => undefined)
    const deadline = Date.now() + 45_000
    while (!settled && Date.now() < deadline) {
      for (const request of (await heartbeat()).t3LocalBridgeRequests ?? []) {
        const payload = answer(request)
        await heartbeat(refusal ? { id: request.id, ok: false, ...refusal }
          : { id: request.id, ok: true, status: 200, payloadGzip: gz(payload) })
      }
      await delay(25)
    }
    return outcome
  }
  return { answering, environmentId, heartbeat, rows }
}
