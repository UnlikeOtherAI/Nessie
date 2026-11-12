import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient, SiteAgentHostAuthorization } from '@prisma/client'
import { AuthorizedActionContextSchema, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference, consumeActorHumanAuthority, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { SiteAgentError } from './site-agent-error.js'

export const hostIdentityDenied = (): never => {
  throw new SiteAgentError('SITE_AGENT_SCOPE_REQUIRED', 'Site assistance could not verify this session.')
}
export const prepareSiteAgentSponsor = async (admission: HumanAuthorityAdmission | undefined,
  actor: AuthorizedActionContext) => {
  if (!admission || actor.actor.actorType !== 'user' || !actor.tenant.teamId
    || !actor.actionContext.uoaIdentity?.assuranceCredentialId) return hostIdentityDenied()
  const prepared = await prepareActorHumanAuthority(admission, actor, { fresh: true })
  if (prepared.decision.status === 'unavailable') {
    throw new SiteAgentError('SITE_AGENT_UNAVAILABLE', 'Site assistance is temporarily unavailable.')
  }
  if (!prepared.actorContext || prepared.decision.status !== 'allowed'
    || prepared.decision.entitlements.kind !== 'uoa'
    || !isAdminRole(prepared.decision.entitlements.organizationRole)
    || !prepared.decision.entitlements.teamIds.includes(actor.tenant.teamId)) return hostIdentityDenied()
  return prepared.actorContext
}

export const lockSiteAgentHostAuthorization = async (tx: Prisma.TransactionClient, id: string) => {
  await tx.$queryRaw`SELECT id FROM site_agent_host_authorizations WHERE id = ${id}::uuid FOR UPDATE`
}
export const consumeSiteAgentSponsor = async (tx: Prisma.TransactionClient, actor: AuthorizedActionContext) => {
  if ((await consumeActorHumanAuthority(tx, actor)).status !== 'allowed') return hostIdentityDenied()
}

export const configureSiteAgentHostIdentity = async (prisma: PrismaClient,
  admission: HumanAuthorityAdmission, actor: AuthorizedActionContext, installationId: string,
  input: { externalTenantRef: string; publicKey: Prisma.InputJsonObject; enabled: boolean }) => {
  const sponsor = await prepareSiteAgentSponsor(admission, actor)
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM site_agent_installations WHERE id = ${installationId}::uuid FOR UPDATE`
    const installation = await tx.siteAgentInstallation.findFirst({ where: { id: installationId,
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
      deletedAt: null, state: 'draft', agent: { deletedAt: null } } })
    if (!installation) return hostIdentityDenied()
    await consumeSiteAgentSponsor(tx, sponsor)
    const previous = await tx.siteAgentHostAuthorization.findUnique({ where: { installationId } })
    const identityNamespace = previous && previous.issuer === installation.frontendOrigin
      && previous.externalTenantRef === input.externalTenantRef ? previous.identityNamespace : randomUUID()
    const data = { identityNamespace, issuer: installation.frontendOrigin, externalTenantRef: input.externalTenantRef,
      publicKey: input.publicKey, enabled: input.enabled, sponsorOrigin: captureHumanAuthorityReference(sponsor) }
    const grant = await tx.siteAgentHostAuthorization.upsert({ where: { installationId },
      create: { id: randomUUID(), installationId, ...data }, update: { ...data, revision: { increment: 1 } } })
    return { enabled: grant.enabled, revision: grant.revision }
  })
}

export const prepareSiteAgentHostAuthorization = async (prisma: PrismaClient,
  admission: HumanAuthorityAdmission | undefined, grant: SiteAgentHostAuthorization) => {
  if (!grant.enabled) return hostIdentityDenied()
  const parsed = AuthorizedActionContextSchema.safeParse(grant.sponsorOrigin)
  if (!parsed.success) return hostIdentityDenied()
  const sponsor = await prepareSiteAgentSponsor(admission, parsed.data)
  const installation = await prisma.siteAgentInstallation.findFirst({ where: { id: grant.installationId,
    organizationId: sponsor.tenant.organizationId, teamId: sponsor.tenant.teamId,
    frontendOrigin: grant.issuer, deletedAt: null, state: 'draft', agent: { deletedAt: null } } })
  if (!installation) return hostIdentityDenied()
  return { sponsor, installation }
}

export const loadSiteAgentHostAuthority = async (input: { prisma: PrismaClient;
  actor: AuthorizedActionContext; installationId: string; origin: string; humanAuthority?: HumanAuthorityAdmission
}) => {
  const marker = input.actor.actionContext.siteAgentHost
  if (!marker) return hostIdentityDenied()
  const grant = await input.prisma.siteAgentHostAuthorization.findUnique({ where: { id: marker.authorizationId } })
  if (!grant || grant.revision !== marker.revision || grant.installationId !== input.installationId
    || grant.issuer !== input.origin) return hostIdentityDenied()
  const prepared = await prepareSiteAgentHostAuthorization(input.prisma, input.humanAuthority, grant)
  const { installation, sponsor } = prepared
  const billing = input.actor.actionContext.billingOrigin
  if (input.actor.actor.actorType !== 'agent' || input.actor.actor.actorId !== installation.agentId
    || input.actor.actionContext.effectiveUserId || input.actor.actionContext.uoaIdentity
    || input.actor.tenant.organizationId !== installation.organizationId
    || input.actor.tenant.teamId !== installation.teamId
    || billing?.userId !== sponsor.actor.actorId
    || JSON.stringify(billing.uoaIdentity) !== JSON.stringify(sponsor.actionContext.uoaIdentity)) {
    return hostIdentityDenied()
  }
  await input.prisma.$transaction(async (tx) => {
    await lockSiteAgentHostAuthorization(tx, grant.id)
    const current = await tx.siteAgentHostAuthorization.findUnique({ where: { id: grant.id } })
    if (!current?.enabled || current.revision !== grant.revision) return hostIdentityDenied()
    await consumeSiteAgentSponsor(tx, sponsor)
  })
  return installation
}
