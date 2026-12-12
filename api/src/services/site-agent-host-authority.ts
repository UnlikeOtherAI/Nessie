import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, isAdminRole, type AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference, consumeActorHumanAuthority, prepareActorHumanAuthority,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { SiteAgentError } from './site-agent-error.js'

export type SiteAgentHostAuthorizationRecord = {
  id: string
  installationId: string
  revision: number
  enabled: boolean
  issuer: string
  externalTenantRef: string
  publicKey: Prisma.JsonValue
  sponsorOrigin: Prisma.JsonValue
  createdAt: Date
  updatedAt: Date
}

export const parseSiteAgentHostAuthorization = (
  value: unknown,
): SiteAgentHostAuthorizationRecord | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const r = value as Record<string, unknown>
  if (typeof r.id !== 'string' || typeof r.installationId !== 'string'
    || typeof r.revision !== 'number' || typeof r.enabled !== 'boolean'
    || typeof r.issuer !== 'string' || typeof r.externalTenantRef !== 'string') return null
  return {
    id: r.id,
    installationId: r.installationId,
    revision: r.revision,
    enabled: r.enabled,
    issuer: r.issuer,
    externalTenantRef: r.externalTenantRef,
    publicKey: (r.publicKey ?? null) as Prisma.JsonValue,
    sponsorOrigin: (r.sponsorOrigin ?? null) as Prisma.JsonValue,
    createdAt: r.createdAt instanceof Date ? r.createdAt : new Date(String(r.createdAt ?? new Date().toISOString())),
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt : new Date(String(r.updatedAt ?? new Date().toISOString())),
  }
}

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
  await tx.$queryRaw`SELECT id FROM site_agent_installations WHERE host_authorization_id = ${id}::uuid FOR UPDATE`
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
    const existing = parseSiteAgentHostAuthorization(installation.hostAuthorization)
    const nowIso = new Date().toISOString()
    const id = existing?.id ?? randomUUID()
    const revision = existing ? existing.revision + 1 : 1
    const stored = {
      id,
      installationId,
      revision,
      enabled: input.enabled,
      issuer: installation.frontendOrigin,
      externalTenantRef: input.externalTenantRef,
      publicKey: input.publicKey,
      sponsorOrigin: captureHumanAuthorityReference(sponsor),
      createdAt: existing ? existing.createdAt.toISOString() : nowIso,
      updatedAt: nowIso,
    }
    await tx.siteAgentInstallation.update({
      where: { id: installationId },
      data: {
        hostAuthorizationId: id,
        hostAuthorization: stored as unknown as Prisma.InputJsonValue,
      },
    })
    return { enabled: stored.enabled, revision: stored.revision }
  })
}

export const prepareSiteAgentHostAuthorization = async (prisma: PrismaClient,
  admission: HumanAuthorityAdmission | undefined, grant: SiteAgentHostAuthorizationRecord) => {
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
  const inst = await input.prisma.siteAgentInstallation.findUnique({
    where: { hostAuthorizationId: marker.authorizationId },
    select: { hostAuthorization: true },
  })
  const grant = parseSiteAgentHostAuthorization(inst?.hostAuthorization)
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
    const row = await tx.siteAgentInstallation.findUnique({
      where: { hostAuthorizationId: grant.id },
      select: { hostAuthorization: true },
    })
    const current = parseSiteAgentHostAuthorization(row?.hostAuthorization)
    if (!current?.enabled || current.revision !== grant.revision) return hostIdentityDenied()
    await consumeSiteAgentSponsor(tx, sponsor)
  })
  return installation
}
