import type { PrismaClient } from '@prisma/client'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  prepareSavedActorHumanAuthority, consumeActorHumanAuthority,
  liveEntitlementsMatchReader, type LiveEntitlements,
  type LiveEntitlementDecision, type HumanAuthorityAdmissionDb,
  type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import type { MailAutomationViewer } from './mail-automation-settings.js'
import { EmailTriggerSetupError } from './email-trigger-conflicts.js'

/** The existing UOA preparation boundary, pinned to this exact live requester. */
export const prepareEmailTriggerAuthority = async (
  prisma: PrismaClient, viewer: MailAutomationViewer, actor: AuthorizedActionContext,
  deps: ResolveLiveEntitlementsDeps = {}, verified?: LiveEntitlements,
) => {
  if (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId) {
    throw new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE', 'This requester has no selected email setup scope.', 404)
  }
  const principal = { organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: actor.actionContext.uoaIdentity }
  const organization = await prisma.organization.findUnique({ where: { id: viewer.organizationId },
    select: { externalOrgId: true } })
  const deny = () => new EmailTriggerSetupError('EMAIL_TRIGGER_UNAVAILABLE',
    'Current email access is no longer available.', 404)
  const unavailable = () => new EmailTriggerSetupError('EMAIL_TRIGGER_AUTHORITY_UNAVAILABLE',
    'Current email access could not be checked. Try again when identity authority is available.', 503)
  let decision: (client: Parameters<typeof resolveLiveEntitlementDecision>[0]) => Promise<LiveEntitlementDecision>
  if (verified) {
    // GET composition passes only this operation's freshly resolved requester.
    if (verified.kind === 'denied'
      || !liveEntitlementsMatchReader(verified, viewer.organizationId, viewer.userId, viewer.teamId)
      || organization?.externalOrgId && verified.kind !== 'uoa') throw deny()
    decision = async () => ({ status: 'allowed', entitlements: verified })
  } else if (organization?.externalOrgId) {
    // Reuse this actor's application factory; a later login cannot supply its receipt.
    const prepared = await prepareSavedActorHumanAuthority(actor, actor)
    if (prepared.decision.status === 'unavailable') throw unavailable()
    if (!prepared.actorContext || prepared.decision.status !== 'allowed') throw deny()
    const original = prepared.actorContext
    decision = async client => {
      if (!('$queryRaw' in client) || typeof client.$queryRaw !== 'function'
        || !('uoaAssuranceCredential' in client)) return { status: 'denied' }
      const current = await consumeActorHumanAuthority(client as HumanAuthorityAdmissionDb, original)
      if (current.status === 'allowed') return { status: 'allowed', entitlements: current.entitlements }
      return current.status === 'unavailable' ? current : { status: 'denied' }
    }
  } else {
    let preparedUoaRead
    try { preparedUoaRead = await prepareUoaEntitlementRead(prisma, principal, deps) }
    catch (error) {
      if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_DENIED') throw deny()
      if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') throw unavailable()
      throw error
    }
    decision = client => resolveLiveEntitlementDecision(client, principal, { ...deps, preparedUoaRead })
  }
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
