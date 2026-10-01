import type { DeviceToken, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, RegisterDeviceRequest, WebPushSubscribeRequest } from '@nessie/schemas'
import { TeamScopeError } from '@nessie/db'
import { bindOriginalNotificationEndpoint, freshTeamAuthority, retireOriginalNotificationEndpoint } from '@nessie/runtime'

import { registerDeviceToken } from './device-token-registration.js'
import { trimWebPushSubscriptionCap } from './web-push-subscriptions.js'
import { readOriginalSessionProtocol } from './original-session-protocol.js'

type EndpointBinding = Awaited<ReturnType<typeof bindOriginalNotificationEndpoint>>
type NativeEnrollment =
  | { kind: 'registered'; device: DeviceToken; ownershipProof?: string; binding: EndpointBinding }
  | { kind: 'ownership_proof_required' | 'stale' }

const originalEndpointOwner = async (actor: AuthorizedActionContext) => {
  const original = await freshTeamAuthority()
  if (original.scope.authorityKind !== 'human_session' || original.scope.principalKind !== 'user'
    || original.control.kind !== 'interactive_session'
    || original.scope.principalId !== actor.actor.actorId
    || original.scope.organizationId !== actor.tenant.organizationId) throw new TeamScopeError()
  return original
}

/** Physical installation proofs still authorize transfer; the new binding supplies no transfer authority. */
export const enrollNativePushEndpoint = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: RegisterDeviceRequest,
): Promise<NativeEnrollment> => {
  const original = await originalEndpointOwner(actor)
  const version = actor.actionContext.pushRegistrationVersion
  const protocol = await readOriginalSessionProtocol()
  if (!version || version !== protocol.pushRegistrationVersion) {
    throw new TeamScopeError('The original registration generation is required.')
  }
  const enrollment = await prisma.$transaction(async (tx): Promise<NativeEnrollment> => {
    const result = await registerDeviceToken(tx, { ...input, organizationId: original.scope.organizationId,
      userId: original.scope.principalId, registrationVersion: BigInt(version) })
    if (result.kind !== 'registered') return { kind: result.kind }
    const binding = await bindOriginalNotificationEndpoint(tx, { endpointKind: 'native', endpointId: result.device.id })
    await original.refresh()
    return { ...result, binding }
  })
  await original.refresh()
  return enrollment
}

/** Retirement is an original native command; serving code cannot allocate a tombstone generation. */
export const retireNativePushEndpoint = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, token: string,
): Promise<void> => {
  const original = await originalEndpointOwner(actor)
  await prisma.$transaction(async (tx) => {
    const endpoint = await tx.deviceToken.findFirst({ where: { token,
      organizationId: original.scope.organizationId, userId: original.scope.principalId, inactiveAt: null },
    select: { id: true } })
    if (endpoint) await retireOriginalNotificationEndpoint(tx, { endpointKind: 'native', endpointId: endpoint.id })
    await original.refresh()
  })
  await original.refresh()
}

/** A browser endpoint retires only the enrollment owned by this original selected source. */
export const retireBrowserPushEndpoint = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpoint: string,
): Promise<void> => {
  const original = await originalEndpointOwner(actor)
  await prisma.$transaction(async (tx) => {
    const subscription = await tx.webPushSubscription.findFirst({ where: { endpoint,
      organizationId: original.scope.organizationId, userId: original.scope.principalId }, select: { id: true } })
    if (subscription) await retireOriginalNotificationEndpoint(tx, { endpointKind: 'web', endpointId: subscription.id })
    await original.refresh()
  })
  await original.refresh()
}

/** Enrollment and original-session lineage either commit together or leave neither effect. */
export const enrollBrowserPushEndpoint = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, input: WebPushSubscribeRequest, userAgent: string | null,
) => {
  const original = await originalEndpointOwner(actor)
  const owner = { organizationId: original.scope.organizationId, userId: original.scope.principalId }
  const enrollment = await prisma.$transaction(async (tx) => {
    const subscription = await tx.webPushSubscription.upsert({
      where: { organizationId_userId_endpoint: { ...owner, endpoint: input.endpoint } },
      create: { ...owner, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth,
        userAgent, lastSeenAt: new Date() },
      update: { p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent, lastSeenAt: new Date() },
    })
    await trimWebPushSubscriptionCap(tx, owner)
    const binding = await bindOriginalNotificationEndpoint(tx, { endpointKind: 'web', endpointId: subscription.id })
    await original.refresh()
    return { subscription, binding }
  })
  await original.refresh()
  return enrollment
}
