import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ExecutorSsoVerification } from '@nessie/schemas'
import {
  executorVerificationBinding, ExecutorError, EXECUTOR_ERROR_CODES, type ExecutorVerificationTarget,
} from '@nessie/executor-manage'
import {
  loadUoaDelegatedIdentitySettings, verifyUoaHumanAction, type UoaAssuranceResolver, type UoaOrgRequestDeps,
} from '@nessie/runtime'

export const executorSsoVerificationAvailable = (actor: AuthorizedActionContext): boolean =>
  actor.actor.actorType === 'user' && !actor.actionContext.agentCredentialId
  && actor.actionContext.uoaIdentity?.tokenVersion != null && loadUoaDelegatedIdentitySettings() !== null

/**
 * How this person proves themselves again before a prepared change goes through: the password they
 * have, a code sent to their sign-in email, or nothing this deployment can offer.
 */
export const executorVerificationMethod = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): Promise<'password' | 'sso_code' | 'unavailable'> => {
  const user = await prisma.user.findUnique({
    where: { id: actor.actor.actorId }, select: { passwordHash: true },
  })
  if (user?.passwordHash) return 'password'
  return executorSsoVerificationAvailable(actor) ? 'sso_code' : 'unavailable'
}

/** What the sign-in email says the code is for. */
const verificationDescription = (kind: ExecutorVerificationTarget['kind'], machine: string): string =>
  kind === 'workspace_promotion'
    ? `Apply a reviewed draft to the files on ${machine}`
    : `Approve machine access changes for ${machine}`

export const executorSsoVerification = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: ExecutorVerificationTarget & { verification?: ExecutorSsoVerification },
  assuranceResolver?: UoaAssuranceResolver,
  transport: UoaOrgRequestDeps = {},
) => {
  const identity = actor.actionContext.uoaIdentity
  const settings = loadUoaDelegatedIdentitySettings()
  if (!executorSsoVerificationAvailable(actor) || !identity || identity.tokenVersion === null || !settings) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED, 'Sign in again to verify this change.')
  }
  const link = await prisma.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
    organizationId: actor.tenant.organizationId, userId: actor.actor.actorId, productSlug: 'nessie',
  } } })
  if (link?.status !== 'linked' || link.uoaSub !== identity.subject
    || link.uoaTokenVersion !== identity.tokenVersion || link.activeOrgId !== identity.organizationId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED, 'Sign in again to verify this change.')
  }
  const binding = await executorVerificationBinding(prisma, actor, input)
  const machine = await prisma.executor.findUnique({ where: { id: binding.executorId }, select: { label: true } })
  return verifyUoaHumanAction(prisma, actor, { actionDigest: binding.actionDigest,
    description: verificationDescription(input.kind, machine?.label ?? 'your machine'),
    verification: input.verification }, assuranceResolver, transport)
}
