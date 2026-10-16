import type { PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision, UoaEntitlementAuthorizationError,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import type { MailAutomationViewer } from './mail-automation-settings.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'

/** The existing UOA preparation boundary, pinned to this exact live requester. */
export const prepareEmailTriggerAuthority = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, actor: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {},
) => {
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'This requester has no selected email setup scope.', 404)
  }
  const principal = { organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: actor.actionContext.uoaIdentity }
  let preparedUoaRead
  try { preparedUoaRead = await prepareUoaEntitlementRead(prisma, principal, deps) }
  catch (error) {
    if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied') {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'Current email access is no longer available.', 404)
    }
    if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable') {
      throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
        'Current email access could not be checked. Try again when identity authority is available.', 503)
    }
    throw error
  }
  const decision = (client: Parameters<typeof resolveLiveEntitlementDecision>[0]) =>
    resolveLiveEntitlementDecision(client, principal, { ...deps, preparedUoaRead })
  return { decision, viewer: async (client: PrismaClient): Promise<MailAutomationViewer | null> => {
    const current = await decision(client)
    if (current.status === 'unavailable') throw new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
      'Current email access could not be checked. Try again when identity authority is available.', 503)
    if (current.status !== 'allowed') return null
    const live = current.entitlements
    if (live.kind === 'uoa') return live.teamIds.includes(viewer.teamId)
      ? { ...viewer, isManager: viewer.isManager && isAdminRole(live.organizationRole),
        uoaMembershipVerified: true } : null
    const member = await client.organizationMember.findUnique({ where: { organizationId_userId: {
      organizationId: viewer.organizationId, userId: viewer.userId } }, select: { role: true, deactivatedAt: true } })
    if (!member || member.deactivatedAt) return null
    if (!await client.team.findFirst({ where: { id: viewer.teamId,
      project: { organizationId: viewer.organizationId } }, select: { id: true } })) return null
    const isManager = viewer.isManager && isAdminRole(member.role)
    const joined = isManager || await client.teamMember.findFirst({ where: {
      teamId: viewer.teamId, userId: viewer.userId, team: { project: { organizationId: viewer.organizationId } } },
    select: { id: true } })
    return joined ? { ...viewer, isManager } : null
  } }
}
export type EmailTriggerAuthority = Awaited<ReturnType<typeof prepareEmailTriggerAuthority>>
