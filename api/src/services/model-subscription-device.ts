import type { Prisma } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import {
  assertServerSubscriptionProvider, assertSubscriptionOwner, deviceFlowForAdapter, generateDeviceStateToken,
  prepareSubscriptionLink, publishSubscriptionSecret, stageSubscriptionSecret,
  ModelSubscriptionError, requireSubscriptionAdapter, SUBSCRIPTION_ERROR_CODES,
  type SubscriptionCoordinatorDeps,
} from '@nessie/model-subscriptions'
import {
  consumeDeviceState, deviceNow, deviceScope, readPayload, POLL_LEASE_MS, STATE_TTL_MS,
  type DeviceOwner, type StatePayload,
} from './model-subscription-device-state.js'

export { sweepExpiredSubscriptionDeviceStates } from './model-subscription-device-state.js'

export type DeviceStartResult = {
  stateToken: string; userCode: string; verificationUri: string; verificationUriComplete?: string
  expiresAt: string; intervalMs: number
}
export type DevicePollResult =
  | { status: 'pending'; intervalMs: number }
  | { status: 'awaiting_confirmation'; accountId: string; accountLabel?: string }
  | { status: 'denied'; reason: string }
  | { status: 'expired' }

const requireStore = (deps: SubscriptionCoordinatorDeps) => {
  if (!deps.secretStore) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.VAULT_UNAVAILABLE,
    'Personal subscriptions are not available on this deployment.')
  return deps.secretStore
}
const notWaiting = () => new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.NOT_FOUND,
  'That sign-in is no longer waiting to be confirmed.')

export const startDeviceAuthorization = async (
  deps: SubscriptionCoordinatorDeps,
  input: { organizationId: string; userId: string; providerKey: string; subscriptionId?: string },
): Promise<DeviceStartResult> => {
  const adapter = requireSubscriptionAdapter(input.providerKey)
  const flow = deviceFlowForAdapter(adapter.key)
  if (!flow) throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.ADAPTER_UNKNOWN,
    'This provider is linked with a key, not a sign-in.')
  requireStore(deps)
  await assertSubscriptionOwner(deps, input)
  let expectedAccountId: string | undefined
  if (input.subscriptionId) {
    const existing = await deps.prisma.modelSubscription.findFirst({ where: {
      id: input.subscriptionId, organizationId: input.organizationId, userId: input.userId, provider: adapter.key,
    } })
    if (!existing) throw notWaiting()
    expectedAccountId = existing.providerAccountId
  }
  const started = await flow.start()
  const stateToken = generateDeviceStateToken()
  const payload: StatePayload = {
    intervalMs: started.intervalMs, pollState: started.pollState, userCode: started.userCode,
    verificationUri: started.verificationUri,
    ...(started.verificationUriComplete ? { verificationUriComplete: started.verificationUriComplete } : {}),
    ...(input.subscriptionId ? { targetSubscriptionId: input.subscriptionId } : {}),
    ...(expectedAccountId ? { expectedAccountId } : {}),
  }
  const now = deviceNow(deps)
  const expiresAt = new Date(Math.min(started.expiresAt, now.getTime() + STATE_TTL_MS))
  await deps.prisma.modelSubscriptionAuthState.create({ data: {
    expiresAt, nextPollAt: new Date(now.getTime() + started.intervalMs),
    organizationId: input.organizationId, userId: input.userId,
    payload: payload as never, provider: adapter.key, token: stateToken,
  } })
  return { expiresAt: expiresAt.toISOString(), intervalMs: started.intervalMs, stateToken,
    userCode: started.userCode, verificationUri: started.verificationUri,
    ...(started.verificationUriComplete ? { verificationUriComplete: started.verificationUriComplete } : {}) }
}

const consume = (deps: SubscriptionCoordinatorDeps, input: DeviceOwner, leaseId?: string) =>
  deps.prisma.$transaction(tx => consumeDeviceState(tx, input.stateToken, {
    ...deviceScope(input), consumedAt: null, ...(leaseId ? { leaseId } : {}),
  }, deviceNow(deps)))

const readOpenState = async (deps: SubscriptionCoordinatorDeps, input: DeviceOwner) => {
  await assertSubscriptionOwner(deps, input)
  const state = await deps.prisma.modelSubscriptionAuthState.findFirst({ where: {
    ...deviceScope(input), consumedAt: null,
  } })
  if (!state) return null
  assertServerSubscriptionProvider(state.provider)
  const now = deviceNow(deps)
  if (state.expiresAt <= now || (state.pollLeaseUntil && state.pollLeaseUntil <= now)) {
    await deps.prisma.$transaction(tx => consumeDeviceState(tx, input.stateToken, {
      ...deviceScope(input), consumedAt: null,
      OR: [{ expiresAt: { lte: now } }, { pollLeaseUntil: { lte: now } }],
    }, now))
    return null
  }
  return state
}

/** The lease belongs to one attempt through provider I/O and the result transaction. */
export const pollDeviceAuthorization = async (
  deps: SubscriptionCoordinatorDeps, input: DeviceOwner,
): Promise<DevicePollResult> => {
  const state = await readOpenState(deps, input)
  if (!state) return { status: 'expired' }
  const payload = readPayload(state.payload)
  if (payload.pendingSecretName && payload.pendingAccountId) return {
    status: 'awaiting_confirmation', accountId: payload.pendingAccountId,
    ...(payload.pendingAccountLabel ? { accountLabel: payload.pendingAccountLabel } : {}),
  }
  const flow = deviceFlowForAdapter(state.provider)
  if (!flow) { await consume(deps, input); return { status: 'expired' } }
  const leaseId = randomUUID()
  const now = deviceNow(deps)
  const owned = { ...deviceScope(input), consumedAt: null, leaseId, leaseKind: 'poll' }
  const claimed = await deps.prisma.modelSubscriptionAuthState.updateMany({ where: {
    ...deviceScope(input), consumedAt: null, expiresAt: { gt: now }, pollLeaseUntil: null,
    payload: { equals: state.payload as Prisma.InputJsonValue },
    OR: [{ nextPollAt: null }, { nextPollAt: { lte: now } }],
  }, data: { leaseId, leaseKind: 'poll', pollLeaseUntil: new Date(now.getTime() + POLL_LEASE_MS) } })
  if (claimed.count !== 1) return { status: 'pending', intervalMs: payload.intervalMs }
  try {
    const result = await flow.poll(payload.pollState)
    if (result.status === 'expired' || result.status === 'denied') {
      const consumed = await consume(deps, input, leaseId)
      return consumed ? result : { status: 'expired' }
    }
    if (result.status === 'pending') {
      const published = await deps.prisma.modelSubscriptionAuthState.updateMany({ where: {
        ...owned, expiresAt: { gt: deviceNow(deps) }, pollLeaseUntil: { gt: deviceNow(deps) },
      }, data: { nextPollAt: new Date(deviceNow(deps).getTime() + result.intervalMs),
        payload: { ...payload, intervalMs: result.intervalMs } as never,
        leaseId: null, leaseKind: null, pollLeaseUntil: null } })
      return published.count === 1 ? result : { status: 'expired' }
    }
    if (payload.expectedAccountId && payload.expectedAccountId !== result.identity.providerAccountId) {
      await consume(deps, input, leaseId)
      throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.ACCOUNT_MISMATCH,
        'That sign-in was for a different account than the one linked here.')
    }
    const staged = await stageSubscriptionSecret(deps, { ...input,
      subscriptionId: input.stateToken, bundle: result.bundle })
    const published = await deps.prisma.$transaction(async tx => {
      const instant = deviceNow(deps)
      const updated = await tx.modelSubscriptionAuthState.updateMany({ where: {
        ...owned, expiresAt: { gt: instant }, pollLeaseUntil: { gt: instant },
      }, data: { leaseId: null, leaseKind: null, pollLeaseUntil: null, payload: {
        ...payload, pendingSecretName: staged.name, pendingAccountId: result.identity.providerAccountId,
        ...(result.identity.accountLabel ? { pendingAccountLabel: result.identity.accountLabel } : {}),
      } as never } })
      if (updated.count !== 1) return false
      await publishSubscriptionSecret(tx, staged, instant)
      return true
    })
    return published ? { status: 'awaiting_confirmation', accountId: result.identity.providerAccountId,
      ...(result.identity.accountLabel ? { accountLabel: result.identity.accountLabel } : {}) } : { status: 'expired' }
  } catch (error) {
    // An uncertain exchange is never retried with the same one-shot device code.
    await consume(deps, input, leaseId)
    throw error
  }
}

/** Publication and consumption share one transaction; cancel cannot leave an active link behind. */
export const confirmDeviceAuthorization = async (
  deps: SubscriptionCoordinatorDeps, input: DeviceOwner,
): Promise<{ subscriptionId: string; created: boolean }> => {
  const state = await readOpenState(deps, input)
  const payload = state ? readPayload(state.payload) : null
  if (!state || !payload?.pendingSecretName || !payload.pendingAccountId) throw notWaiting()
  const leaseId = randomUUID()
  const now = deviceNow(deps)
  const claimed = await deps.prisma.modelSubscriptionAuthState.updateMany({ where: {
    ...deviceScope(input), consumedAt: null, expiresAt: { gt: now }, pollLeaseUntil: null,
    payload: { path: ['pendingSecretName'], equals: payload.pendingSecretName },
  }, data: { leaseId, leaseKind: 'confirm', pollLeaseUntil: new Date(now.getTime() + POLL_LEASE_MS) } })
  if (claimed.count !== 1) throw notWaiting()
  try {
    const bundle = await requireStore(deps).read(payload.pendingSecretName)
    const publish = await prepareSubscriptionLink(deps, {
      bundle, identity: { providerAccountId: payload.pendingAccountId,
        ...(payload.pendingAccountLabel ? { accountLabel: payload.pendingAccountLabel } : {}) },
      organizationId: input.organizationId, userId: input.userId, providerKey: state.provider,
      ...(payload.targetSubscriptionId ? { subscriptionId: payload.targetSubscriptionId } : {}),
    })
    return await deps.prisma.$transaction(async tx => {
      const instant = deviceNow(deps)
      const consumed = await consumeDeviceState(tx, input.stateToken, {
        ...deviceScope(input), consumedAt: null, leaseId, leaseKind: 'confirm',
        expiresAt: { gt: instant }, pollLeaseUntil: { gt: instant },
      }, instant)
      if (!consumed) throw notWaiting()
      const { subscription, created } = await publish(tx)
      return { subscriptionId: subscription.id, created }
    })
  } catch (error) {
    await consume(deps, input, leaseId)
    throw error
  }
}

export const cancelDeviceAuthorization = async (
  deps: SubscriptionCoordinatorDeps, input: DeviceOwner,
): Promise<void> => { await consume(deps, input) }

export const _internals = { POLL_LEASE_MS, STATE_TTL_MS }
