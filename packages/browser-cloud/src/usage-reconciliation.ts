import type { BrowserbaseClient } from './browserbase-client.js'
import type { BrowserbaseSessionReceipt } from './browserbase-receipt.js'
import { loadClient, markConnectionNeedsAttention, type CloudBrowserDeps } from './session-foundation.js'

/** Query by the durable dispatch id after a lost create response. Never creates a replacement. */
export const recoverCloudBrowserReceipt = async (
  deps: CloudBrowserDeps,
  browserId: string,
  client: BrowserbaseClient,
): Promise<BrowserbaseSessionReceipt | null> => {
  const row = await deps.prisma.cloudBrowser.findUniqueOrThrow({
    where: { id: browserId },
    select: { browserbaseSessionId: true, providerCreateStartedAt: true, connectionId: true },
  })
  if (row.browserbaseSessionId) return client.receipt(row.browserbaseSessionId)
  if (!row.providerCreateStartedAt) return null
  const found = await client.findByDispatch(browserId)
  if (found.length !== 1) {
    // More than one result is a provider or dispatch invariant violation. Stop all observed spend,
    // retain the hold, and require reconciliation instead of choosing an arbitrary receipt to charge.
    if (found.length > 1) {
      for (const receipt of found)
        if (!receipt.terminal) await client.endSession(receipt.id).catch(() => undefined)
      await deps.prisma.cloudBrowser.updateMany({
        where: { id: browserId },
        data: {
          billingState: 'reconciliation',
          billingError: 'Multiple provider sessions matched one dispatch.',
        },
      })
      await markConnectionNeedsAttention(deps.prisma, {
        connectionId: row.connectionId,
        reason: 'billing_reconciliation',
        detail: 'Multiple provider sessions matched one dispatch.',
      })
    }
    return null
  }
  const receipt = found[0]!
  await deps.prisma.cloudBrowser.updateMany({
    where: { id: browserId, browserbaseSessionId: null },
    data: { browserbaseSessionId: receipt.id },
  })
  return receipt
}

/** Retriable delivery, independent of the physical browser's terminal state and the person's login. */
export const reconcileCloudBrowserBilling = async (
  deps: CloudBrowserDeps,
  browserId: string,
): Promise<void> => {
  const row = await deps.prisma.cloudBrowser.findUnique({
    where: { id: browserId },
    include: { connection: { select: { id: true, apiKeyRef: true, projectId: true, scope: true } } },
  })
  if (!row?.billingState || ['settled', 'released'].includes(row.billingState) || !deps.billing) return
  try {
    if (!row.providerCreateStartedAt || row.providerNoSessionProof) {
      // The caller first commits a terminal local state. The dispatch CAS can never win after that.
      if (['allocating', 'active'].includes(row.status)) return
      const proof =
        row.providerNoSessionProof === 'provider_rejected' && row.providerRejectionStatus
          ? { proof: 'provider_rejected' as const, provider_http_status: row.providerRejectionStatus }
          : { proof: 'no_provider_dispatch' as const }
      await deps.billing.releaseUncreated(browserId, proof)
      await deps.prisma.cloudBrowser.updateMany({
        where: { id: browserId, billingState: { in: ['pending', 'reserved', 'reconciliation'] } },
        data: { billingState: 'released', billingError: null },
      })
      return
    }
    const client = await loadClient(deps, row.connection)
    const receipt = await recoverCloudBrowserReceipt(deps, browserId, client)
    if (!receipt?.terminal || !receipt.startedAt || !receipt.endedAt) {
      await deps.prisma.cloudBrowser.updateMany({
        where: { id: browserId },
        data: { updatedAt: deps.now?.() ?? new Date() },
      })
      return
    }
    if (receipt.dispatchId !== browserId || receipt.projectId !== row.connection.projectId) {
      throw new Error('Provider receipt does not match this browser.')
    }
    const state = await deps.billing.settle(browserId, receipt)
    await deps.prisma.cloudBrowser.updateMany({
      where: { id: browserId, billingState: { in: ['pending', 'reserved', 'reconciliation'] } },
      data: {
        billingState: state,
        billingError: state === 'settled' ? null : 'Provider usage needs billing reconciliation.',
      },
    })
    if (state === 'reconciliation')
      await markConnectionNeedsAttention(deps.prisma, {
        connectionId: row.connectionId,
        reason: 'billing_reconciliation',
        detail: 'Provider usage exceeded the reserved time or included unexpected proxy charges.',
      })
  } catch {
    await deps.prisma.cloudBrowser.updateMany({
      where: { id: browserId, billingState: { in: ['pending', 'reserved', 'reconciliation'] } },
      data: { billingError: 'Usage delivery is pending. The reserved funds are retained.' },
    })
  }
}

export const reconcilePendingCloudBrowserBilling = async (
  deps: CloudBrowserDeps,
  limit: number,
): Promise<void> => {
  const rows = await deps.prisma.cloudBrowser.findMany({
    where: {
      billingState: { in: ['pending', 'reserved', 'reconciliation'] },
      OR: [
        { expiresAt: { lte: deps.now?.() ?? new Date() } },
        { status: { in: ['failed', 'released', 'unknown'] } },
      ],
    },
    select: { id: true },
    orderBy: { updatedAt: 'asc' },
    take: limit,
  })
  for (const row of rows) await reconcileCloudBrowserBilling(deps, row.id)
}
