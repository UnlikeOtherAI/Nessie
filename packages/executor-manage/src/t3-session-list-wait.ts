import { setTimeout as delay } from 'node:timers/promises'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { AuthorizedActionContext, T3SessionList } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { readT3LocalBridgeStatus } from './t3-local-bridge.js'
import { readT3SessionLists } from './t3-local-sessions.js'

const LIST_WAIT_MS = 12_000
const STRAGGLER_WAIT_MS = 5_000
const BRIDGE_WAIT_MS = 6_000

const expected = (list: T3SessionList) => list.enabled && list.available && !list.serviceOnly && !list.snapshot

/**
 * A computer sends its session list only while somebody looks at it, and a page keeps asking. A program asks once,
 * so this waits for the lists the read has just requested. Once one computer has answered, the others get a few
 * seconds more: a computer that stays silent longer has no T3 Code open, and must not hold up the rest.
 */
export async function awaitT3SessionLists(db: PrismaClient, encryption: EncryptionKeyRingInput,
  actor: AuthorizedActionContext, executorId?: string, waitMs = LIST_WAIT_MS): Promise<T3SessionList[]> {
  let deadline = Date.now() + waitMs
  let answered = false
  for (;;) {
    const lists = await readT3SessionLists(db, encryption, actor, executorId)
    if (!lists.some(expected)) return lists
    if (!answered && lists.some(list => list.snapshot)) {
      answered = true
      deadline = Math.min(deadline, Date.now() + STRAGGLER_WAIT_MS)
    }
    if (Date.now() >= deadline) return lists
    await delay(300)
  }
}

/** The list and the connection that carries messages start separately; the second can be a heartbeat behind. */
export async function awaitT3LocalBridge(db: PrismaClient, actor: AuthorizedActionContext, executorId: string,
  waitMs = BRIDGE_WAIT_MS): Promise<boolean> {
  const deadline = Date.now() + waitMs
  for (;;) {
    if ((await readT3LocalBridgeStatus(db, actor, executorId)).ready) return true
    if (Date.now() >= deadline) return false
    await delay(200)
  }
}
