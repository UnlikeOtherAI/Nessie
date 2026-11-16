import type { BrowserViewport } from '@nessie/schemas'
import type { BrowserbaseClient, BrowserbaseSession } from './browserbase-client.js'
import type { CloudBrowserPayer } from './billing.js'
import type { OpenSessionInput, OpenSessionResult } from './session-admission.js'
import { CLOUD_BROWSER_ERROR_CODES, CloudBrowserError, isCloudBrowserError } from './errors.js'
import {
  loadClient,
  markConnectionNeedsAttention,
  type CloudBrowserDeps,
  type ResolvedConnection,
} from './session-foundation.js'
import { sealConnectCapability } from './session-capability.js'
import { reconcileCloudBrowserBilling } from './usage-reconciliation.js'

/** UOA reserves first; the local one-shot marker is committed before the only provider create call. */
export const dispatchCloudBrowser = async (
  deps: CloudBrowserDeps,
  input: OpenSessionInput & { billingPayer: CloudBrowserPayer; teamId: string },
  admission: { connection: ResolvedConnection; ownerId: string; browserId: string },
  timing: { hardExpiresAt: Date; expiresAt: Date; viewport: BrowserViewport },
): Promise<OpenSessionResult> => {
  let client: BrowserbaseClient | null = null
  let remote: BrowserbaseSession | null = null
  let createStarted = false
  const now = () => deps.now?.() ?? new Date()
  try {
    if (!deps.billing || !admission.connection.projectId)
      throw new CloudBrowserError(CLOUD_BROWSER_ERROR_CODES.BILLING_SETUP_REQUIRED,
        'Ask a Nessie instance superuser to configure cloud browser billing.')
    client = await loadClient(deps, admission.connection)
    const maxDurationSeconds = Math.max(
      60,
      Math.ceil((timing.hardExpiresAt.getTime() - now().getTime()) / 1000),
    )
    const reservation = await deps.billing.reserve({
      dispatchId: admission.browserId,
      organizationId: input.organizationId,
      teamId: input.teamId,
      payer: input.billingPayer,
      projectId: admission.connection.projectId,
      maxDurationSeconds,
      runId: input.runId,
    })
    if (reservation.state !== 'reserved')
      throw new Error('This browser reservation cannot start a new session.')
    const stored = await deps.prisma.cloudBrowser.updateMany({
      where: {
        id: admission.browserId,
        status: 'allocating',
        billingState: 'pending',
        providerCreateStartedAt: null,
      },
      data: { billingReservationId: reservation.reservationId, billingState: 'reserved' },
    })
    if (stored.count !== 1 || !(await deps.billing.claim(admission.browserId))) {
      throw new Error('This browser reservation was already claimed or cancelled.')
    }
    const claimed = await deps.prisma.cloudBrowser.updateMany({
      where: {
        id: admission.browserId,
        status: 'allocating',
        billingState: 'reserved',
        providerCreateStartedAt: null,
        expiresAt: { gt: now() },
      },
      data: { providerCreateStartedAt: now() },
    })
    if (claimed.count !== 1) throw new Error('This browser session expired before it could start.')
    createStarted = true
    remote = await client.createSession({
      timeoutSeconds: Math.min(
        maxDurationSeconds,
        Math.max(60, Math.ceil((timing.hardExpiresAt.getTime() - now().getTime()) / 1000)),
      ),
      dispatchId: admission.browserId,
      keepAlive: input.runId === null || Boolean(input.agentBrowser),
      viewport: timing.viewport,
      ...(input.agentBrowser
        ? { contextId: input.agentBrowser.browserbaseContextId, persistContext: true }
        : {}),
    })
    const created = remote
    await deps.prisma.$transaction(async (tx) => {
      const browser = await tx.cloudBrowser.updateMany({
        where: { id: admission.browserId, status: 'allocating', billingState: 'reserved' },
        data: {
          status: 'active',
          browserbaseSessionId: created.id,
          connectCapabilityCiphertext: sealConnectCapability(input.encryptionSecret, created.connectUrl),
        },
      })
      const owner = await tx.cloudBrowserSession.updateMany({
        where: { id: admission.ownerId, status: 'allocating' },
        data: { status: 'active', originGate: input.originGate },
      })
      if (browser.count !== 1 || owner.count !== 1)
        throw new Error('This browser was cancelled during creation.')
    })
    if (input.agentBrowser)
      await deps.prisma.agentBrowser
        .update({ where: { id: input.agentBrowser.id }, data: { lastUsedAt: now() } })
        .catch(() => undefined)
    return {
      sessionId: admission.ownerId,
      browserId: admission.browserId,
      browserbaseSessionId: remote.id,
      connectUrl: remote.connectUrl,
      expiresAt: timing.expiresAt,
      joined: false,
    }
  } catch (error) {
    // A timeout after dispatch may have created a paid browser. Never turn that uncertainty into a free retry.
    const rejected = createStarted && !remote && isCloudBrowserError(error) && error.providerCreateRejected
    const noSessionProof = !createStarted ? 'no_provider_dispatch' : rejected ? 'provider_rejected' : null
    let stopped = false
    if (remote && client) {
      try {
        await client.endSession(remote.id)
        stopped = true
      } catch {
        /* Reaper retains the remote obligation. */
      }
    }
    await deps.prisma.cloudBrowser
      .updateMany({
        where: { id: admission.browserId, status: { in: ['allocating', 'active', 'releasing', 'unknown'] } },
        data: {
          status: noSessionProof ? 'failed' : stopped ? 'released' : 'unknown',
          ...(noSessionProof
            ? {
                providerNoSessionProof: noSessionProof,
                providerRejectionStatus: rejected ? error.status : null,
              }
            : {}),
          ...(remote ? { browserbaseSessionId: remote.id } : {}),
          ...(noSessionProof || stopped ? { endedAt: now() } : {}),
          connectCapabilityCiphertext: null,
          releasedBy: 'open_failed',
          lastError: 'Browser creation did not complete.',
        },
      })
      .catch(() => undefined)
    await deps.prisma.cloudBrowserSession
      .updateMany({
        where: { id: admission.ownerId, status: { in: ['allocating', 'active'] } },
        data: {
          status: 'failed',
          endedAt: now(),
          releasedBy: 'open_failed',
          lastError: 'Browser creation did not complete.',
        },
      })
      .catch(() => undefined)
    await reconcileCloudBrowserBilling(deps, admission.browserId).catch(() => undefined)
    if (isCloudBrowserError(error) && error.code === CLOUD_BROWSER_ERROR_CODES.AUTH_FAILED) {
      await markConnectionNeedsAttention(deps.prisma, {
        connectionId: admission.connection.id,
        reason: 'auth_failed',
        detail: error.message,
      })
    }
    if (error instanceof CloudBrowserError) throw error
    throw new CloudBrowserError(
      CLOUD_BROWSER_ERROR_CODES.BILLING_UNAVAILABLE,
      'The browser could not start. Try again later; any unresolved provider session must finish reconciling first.',
    )
  }
}
