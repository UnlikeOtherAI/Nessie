import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { ExecutorVerificationChallengeSchema, type AuthorizedActionContext,
  type ExecutorSsoVerification } from '@nessie/schemas'
import { createUoaSubjectAssertion, loadUoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'
import type { UoaAssuranceResolver } from './uoa-assurance-custody.js'

export class UoaInteractiveActionRequiredError extends Error {
  override readonly name = 'UoaInteractiveActionRequiredError'
}

/** A concrete UOA action-verification request. A user-shaped delegated agent
 * credential is not interactive-human authority. No local confirmation boolean.
 */
export async function verifyUoaHumanAction(db: PrismaClient, actor: AuthorizedActionContext,
  input: { actionDigest: string; description: string; verification?: ExecutorSsoVerification },
  assuranceResolver?: UoaAssuranceResolver, transport: UoaOrgRequestDeps = {}) {
  const identity = actor.actionContext.uoaIdentity
  const settings = loadUoaDelegatedIdentitySettings()
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId
    || !identity || identity.tokenVersion == null || !settings) {
    throw new UoaInteractiveActionRequiredError('Interactive UOA admission required.')
  }
  const link = await db.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, productSlug: 'nessie',
  } } })
  if (link?.status !== 'linked' || link.uoaSub !== identity.subject
    || link.uoaTokenVersion !== identity.tokenVersion || link.activeOrgId !== identity.organizationId) {
    throw new UoaInteractiveActionRequiredError('Current UOA account linkage required.')
  }
  const result = await requestUoaOrganization(settings,
    `/auth/action-verification/${input.verification ? 'verify' : 'start'}`, {
      method: 'POST', body: { actionDigest: input.actionDigest,
        ...(input.verification ?? { description: input.description }) },
    }, { ...transport, subjectAssertion: await createUoaSubjectAssertion({ ...settings, assuranceResolver }, {
      organizationId: identity.organizationId, subject: identity.subject, teamId: identity.teamId,
      tokenVersion: identity.tokenVersion, assuranceCredentialId: identity.assuranceCredentialId,
    }, `${settings.authBaseUrl}/org`) })
  return input.verification
    ? z.object({ verified: z.literal(true), actionDigest: z.literal(input.actionDigest) }).parse(result)
    : ExecutorVerificationChallengeSchema.parse(result)
}
