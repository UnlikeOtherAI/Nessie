import { captureBrowserCloudFault } from './faults.js'
import { Prisma } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'

import { connectCdp, type CdpClient } from './cdp-client.js'
import { CAPTURE_TIMEOUT_MS, captureSessionTabs } from './agent-browser-tabs.js'
import { forgetSecureEntries } from './secure-entry.js'
import { loadSessionReleaseCapability } from './session-capability.js'
import {
  BLOCKING_SESSION_STATUSES,
  LIVE_SESSION_STATUSES,
  loadClient,
  type CloudBrowserDeps,
} from './session-foundation.js'
import { recoverCloudBrowserReceipt, reconcileCloudBrowserBilling, reconcilePendingCloudBrowserBilling } from './usage-reconciliation.js'
import { closeOwnedTabs } from './tab-handles.js'

/**
 * Leaving a shared live browser, and stopping it.
 *
 * An owner — a run's agent, a person's direct use — leaves on its own: its
 * tabs are captured and closed, and every other owner carries on. The browser
 * itself is stopped only when its last owner leaves, or by the reaper, so
 * money is counted once per browser. Both decisions are taken under the
 * browser row's lock, which a joining owner takes too: a join and the last
 * owner's leave can never both win.
 */

const withTimeout = <T>(work: Promise<T>, timeoutMs: number): Promise<T | null> =>
  Promise.race([
    work,
    new Promise<null>((resolve) => { setTimeout(() => resolve(null), timeoutMs).unref?.() }),
  ])

/**
 * One bounded dial for an owner on its way out: capture its tabs into its
 * store, close them when the browser stays up for others, or both. Never
 * throws — the release behind it runs whatever happens here.
 */
const tidyOwnerTabs = async (
  deps: CloudBrowserDeps,
  input: {
    sessionId: string
    connectUrl: string
    capture: boolean
    close: boolean
    encryptionSecret: EncryptionKeyRingInput
  },
): Promise<void> => {
  let cdp: CdpClient | null = null
  try {
    await withTimeout((async () => {
      cdp = await (deps.connect ?? connectCdp)(input.connectUrl)
      if (input.capture) {
        await captureSessionTabs(deps.prisma, {
          cdp, encryptionSecret: input.encryptionSecret, sessionId: input.sessionId,
        })
      }
      if (input.close) await closeOwnedTabs(deps.prisma, { cdp, sessionId: input.sessionId })
    })(), CAPTURE_TIMEOUT_MS)
  } catch {
    // A picture or a tidy-up is never worth holding the release.
  } finally {
    ;(cdp as CdpClient | null)?.close()
  }
}

/**
 * Stop one browser, locally and remotely, ending every owner still in it.
 *
 * The local claim comes first (`live → releasing`) so two releasers cannot
 * both call Browserbase, and the row only reaches `released` once the remote
 * stop returned. A remote failure leaves `unknown` rather than `released`,
 * because a row that says released while a browser is still billing is the
 * one lie this table must not tell.
 */
const stopBrowser = async (
  deps: CloudBrowserDeps,
  input: { browserId: string; releasedBy: string; stopAttempt: number },
): Promise<boolean> => {
  const row = await deps.prisma.cloudBrowser.findUnique({
    where: { id: input.browserId },
    select: {
      browserbaseSessionId: true, providerCreateStartedAt: true, status: true, stopAttempts: true,
      connection: { select: { id: true, projectId: true, apiKeyRef: true, scope: true } },
    },
  })
  if (!row || row.status !== 'releasing' || row.stopAttempts !== input.stopAttempt) return false
  if (!row.browserbaseSessionId && !row.providerCreateStartedAt) {
    // Releasing was committed before this read, so admission cannot start a provider request now.
    await deps.prisma.cloudBrowser.updateMany({ where: { id: input.browserId, providerCreateStartedAt: null,
      status: 'releasing', stopAttempts: input.stopAttempt },
      data: { status: 'released', endedAt: new Date(), releasedBy: input.releasedBy } })
    await reconcileCloudBrowserBilling(deps, input.browserId)
    return true
  }
  try {
    const client = await loadClient(deps, {
      id: row.connection.id,
      scope: row.connection.scope,
      projectId: row.connection.projectId,
      apiKeyRef: row.connection.apiKeyRef,
    })
    const receipt = row.browserbaseSessionId ? null : await recoverCloudBrowserReceipt(deps, input.browserId, client)
    const providerId = row.browserbaseSessionId ?? receipt?.id
    if (!providerId) throw new Error('Provider creation is still being reconciled.')
    if (!receipt?.terminal) await client.endSession(providerId)
    await deps.prisma.cloudBrowser.updateMany({
      where: { id: input.browserId, status: 'releasing', stopAttempts: input.stopAttempt },
      data: { status: 'released', endedAt: new Date(), releasedBy: input.releasedBy },
    })
    await reconcileCloudBrowserBilling(deps, input.browserId)
    return true
  } catch (error) {
    captureBrowserCloudFault(error, 'release', 'remote_stop_failed')
    await deps.prisma.cloudBrowser.updateMany({
      where: { id: input.browserId, status: 'releasing', stopAttempts: input.stopAttempt },
      data: {
        status: 'unknown',
        releasedBy: input.releasedBy,
        lastError: (error as Error).message.slice(0, 500),
        stopRetryAt: new Date((deps.now?.() ?? new Date()).getTime()
          + Math.min(15 * 60_000, 30_000 * 2 ** Math.min(5, Math.max(0, input.stopAttempt - 1)))),
      },
    })
    return false
  }
}

const lockBrowser = (tx: Prisma.TransactionClient, browserId: string) =>
  tx.$queryRaw(Prisma.sql`SELECT id FROM cloud_browsers WHERE id = ${browserId}::uuid FOR UPDATE`)

/**
 * Claim a browser for stopping and end its owners, under its lock.
 * `releasing` is deliberately NOT claimable: three writers can race here (the
 * tool, the terminal transition, the reaper) and including it let two of them
 * both call Browserbase, with the loser's failure path then overwriting the
 * winner's `released` row.
 */
const claimBrowserStop = async (
  tx: Prisma.TransactionClient,
  input: { browserId: string; releasedBy: string; now: Date },
): Promise<number | null> => {
  const claimed = await tx.cloudBrowser.updateMany({
    where: { id: input.browserId, status: { in: ['allocating', 'active', 'unknown'] },
      ...(input.releasedBy === 'reaper' ? { stopRetryAt: { lte: input.now } } : {}) },
    // The capability dies with the claim, not with the remote stop: from here
    // the browser is not drivable by anyone, and a sealed connect URL sitting
    // in a released row is a bearer token with no browser to bound it.
    data: { status: 'releasing', connectCapabilityCiphertext: null,
      stopAttempts: { increment: 1 }, stopRetryAt: new Date(input.now.getTime() + 5 * 60_000) },
  })
  if (claimed.count !== 1) return null
  // Every owner still in it ends here, and what was entered into them with them.
  const ending = await tx.cloudBrowserSession.findMany({
    where: { browserId: input.browserId, status: { in: [...LIVE_SESSION_STATUSES] } },
    select: { id: true },
  })
  await forgetSecureEntries(tx, ending.map((row) => row.id))
  await tx.cloudBrowserSession.updateMany({
    where: { browserId: input.browserId, status: { in: [...LIVE_SESSION_STATUSES] } },
    data: {
      status: 'released', endedAt: new Date(), releasedBy: input.releasedBy,
      originGate: Prisma.DbNull, controlledByUserId: null, controlClaimedAt: null,
    },
  })
  // Carry this claim's generation across the transaction boundary. A process
  // paused before its first provider read must not borrow a newer claim.
  const row = await tx.cloudBrowser.findUniqueOrThrow({
    where: { id: input.browserId }, select: { stopAttempts: true },
  })
  return row.stopAttempts
}

/**
 * One owner leaves its browser.
 *
 * Its tabs are captured into its store first — the Browser column always has
 * the owner's last picture to show — unless the caller just captured over the
 * socket it drives (a tool close, the run's terminal capture, a viewer Done)
 * or there is nothing worth keeping (a browser that failed to open). When
 * other owners stay, its tabs are closed so the browser carries none of them,
 * and the browser goes on; when it was the last, the browser is stopped.
 */
export const releaseCloudBrowserSession = async (
  deps: CloudBrowserDeps,
  input: {
    sessionId: string
    releasedBy: string
    skipCapture?: boolean
  },
): Promise<boolean> => {
  const owner = await deps.prisma.cloudBrowserSession.findUnique({
    where: { id: input.sessionId },
    select: {
      browserId: true,
      status: true,
      browser: { select: { agentBrowserId: true, status: true } },
    },
  })
  if (!owner || !(LIVE_SESSION_STATUSES as readonly string[]).includes(owner.status)) return false

  // The capability is read before anything is claimed and used after, so the
  // claim — what stops a second releaser calling Browserbase — is never held
  // up by a picture or a tidy-up.
  const others = await deps.prisma.cloudBrowserSession.count({
    where: { browserId: owner.browserId, id: { not: input.sessionId }, status: { in: [...LIVE_SESSION_STATUSES] } },
  })
  const capture = !input.skipCapture && owner.browser.agentBrowserId !== null
  if ((capture || others > 0) && owner.browser.status === 'active' && deps.encryptionSecret) {
    const capability = await loadSessionReleaseCapability(deps.prisma, {
      sessionId: input.sessionId,
      encryptionSecret: deps.encryptionSecret,
    })
    if (capability) {
      await tidyOwnerTabs(deps, {
        sessionId: input.sessionId,
        connectUrl: capability.connectUrl,
        capture,
        close: others > 0,
        encryptionSecret: deps.encryptionSecret,
      })
    }
  }

  const outcome = await deps.prisma.$transaction(async (tx) => {
    // The owner's row first, then the browser's: the order every owner-scoped
    // write takes them in (`tab-handles.ts`). A joiner holds the browser's
    // lock while it inserts itself, so the count below sees it or the joiner
    // sees the stop.
    const left = await tx.cloudBrowserSession.updateMany({
      where: { id: input.sessionId, status: { in: [...LIVE_SESSION_STATUSES] } },
      data: {
        status: 'released', endedAt: new Date(), releasedBy: input.releasedBy,
        originGate: Prisma.DbNull, controlledByUserId: null, controlClaimedAt: null,
      },
    })
    if (left.count !== 1) return { left: false, stop: null }
    // A password entered into this owner's pages is not kept a moment past
    // them (secure-entry.ts): the release that ends the session ends it.
    await forgetSecureEntries(tx, [input.sessionId])
    await lockBrowser(tx, owner.browserId)
    const remaining = await tx.cloudBrowserSession.count({
      where: { browserId: owner.browserId, status: { in: [...LIVE_SESSION_STATUSES] } },
    })
    if (remaining > 0) return { left: true, stop: null }
    const stop = await claimBrowserStop(tx, { browserId: owner.browserId, releasedBy: input.releasedBy,
      now: deps.now?.() ?? new Date() })
    return { left: true, stop }
  })
  if (outcome.stop !== null) return stopBrowser(deps, {
    browserId: owner.browserId, releasedBy: input.releasedBy, stopAttempt: outcome.stop,
  })
  return outcome.left
}

/**
 * Stop a browser outright, whoever is in it: the reaper's past-deadline and
 * leftover browsers. Each owner still in it is captured first when there is
 * time to; the stop itself never waits on a picture.
 */
export const releaseCloudBrowser = async (
  deps: CloudBrowserDeps,
  input: { browserId: string; releasedBy: string },
): Promise<boolean> => {
  const owners = await deps.prisma.cloudBrowserSession.findMany({
    where: { browserId: input.browserId, status: { in: [...LIVE_SESSION_STATUSES] } },
    select: { id: true },
  })
  if (owners.length > 0) {
    let released = false
    for (const row of owners) {
      // The last owner's release stops the browser.
      released = await releaseCloudBrowserSession(deps, { sessionId: row.id, releasedBy: input.releasedBy }) || released
    }
    const still = await deps.prisma.cloudBrowser.count({
      where: { id: input.browserId, status: { in: ['allocating', 'active', 'unknown'] } },
    })
    if (still === 0) return released
  }
  const claimed = await deps.prisma.$transaction(async (tx) => {
    await lockBrowser(tx, input.browserId)
    return claimBrowserStop(tx, { ...input, now: deps.now?.() ?? new Date() })
  })
  return claimed !== null ? stopBrowser(deps, { ...input, stopAttempt: claimed }) : false
}

/**
 * End whatever a run still holds. Fused to the run's terminal transition
 * so completion, failure, budget stop and cancellation all free the browser
 * without anyone remembering to.
 */
export const releaseSessionsForRun = async (
  deps: CloudBrowserDeps,
  input: { runId: string; releasedBy: string; skipCapture?: boolean },
): Promise<number> => {
  const rows = await deps.prisma.cloudBrowserSession.findMany({
    where: { runId: input.runId, status: { in: [...LIVE_SESSION_STATUSES] } },
    select: { id: true },
  })
  let released = 0
  for (const row of rows) {
    if (await releaseCloudBrowserSession(deps, {
      sessionId: row.id,
      releasedBy: input.releasedBy,
      skipCapture: input.skipCapture,
    })) {
      released += 1
    }
  }
  return released
}

/**
 * End owners whose run crashed before any terminal transition, or whose idle
 * window closed, and stop browsers that outlived their TTL or that nobody is
 * in any more. Reaping means calling Browserbase — a row flipped locally while
 * the remote browser keeps billing is exactly the leak this exists to prevent.
 */
export const reapExpiredCloudBrowserSessions = async (
  deps: CloudBrowserDeps,
  options: { limit?: number } = {},
): Promise<number> => {
  const now = deps.now?.() ?? new Date()
  await deps.prisma.cloudBrowser.updateMany({
    where: { status: 'releasing', stopRetryAt: { lte: now } },
    data: { status: 'unknown' },
  })
  const limit = options.limit ?? 20
  let reaped = 0
  const owners = await deps.prisma.cloudBrowserSession.findMany({
    where: { status: { in: [...LIVE_SESSION_STATUSES] }, expiresAt: { lte: now } },
    select: { id: true },
    take: limit,
    orderBy: { expiresAt: 'asc' },
  })
  for (const row of owners) {
    if (await releaseCloudBrowserSession(deps, { sessionId: row.id, releasedBy: 'reaper' })) reaped += 1
  }
  const browsers = await deps.prisma.cloudBrowser.findMany({
    where: {
      stopRetryAt: { lte: now },
      OR: [
        // `unknown` is included on purpose: it is the state a failed remote
        // stop leaves behind, and it is exactly the row most likely to still
        // be costing money.
        { status: { in: [...BLOCKING_SESSION_STATUSES] }, expiresAt: { lte: now } },
        // A running browser nobody is in: its last owner's leave did not get
        // as far as stopping it.
        { status: { in: ['active', 'unknown'] }, owners: { none: { status: { in: [...LIVE_SESSION_STATUSES] } } } },
      ],
    },
    select: { id: true },
    take: limit,
    orderBy: [{ stopRetryAt: 'asc' }, { expiresAt: 'asc' }, { id: 'asc' }],
  })
  for (const row of browsers) {
    if (await releaseCloudBrowser(deps, { browserId: row.id, releasedBy: 'reaper' })) reaped += 1
  }
  await reconcilePendingCloudBrowserBilling(deps, limit)
  return reaped
}
