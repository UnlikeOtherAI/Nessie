import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import { importJWK, jwtVerify } from 'jose'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { z } from 'zod'
import { consumeSiteAgentSponsor, hostIdentityDenied, lockSiteAgentHostAuthorization,
  parseSiteAgentHostAuthorization, prepareSiteAgentHostAuthorization } from './site-agent-host-authority.js'

export const SiteAgentHostPublicKey = z.object({ kty: z.literal('RSA'), n: z.string().min(342).max(1400),
  e: z.literal('AQAB'), kid: z.string().min(1).max(80), alg: z.literal('RS256'), use: z.literal('sig') }).strict()
const Ref = z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u)
const Claims = z.object({ iss: z.string(), aud: z.string(), sub: Ref, sid: Ref,
  tenant: Ref, installationId: z.string().uuid(), hostOrigin: z.string(), jti: z.string().uuid(),
  iat: z.number().int(), exp: z.number().int() }).strict()
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
export const siteAgentHostAudience = (publicId: string) => `nessie:site-agent:${publicId}`

export const issueSiteAgentHostHandoff = async (prisma: PrismaClient,
  admission: HumanAuthorityAdmission | undefined, publicId: string, assertion: string) => {
  const installation = await prisma.siteAgentInstallation.findUnique({ where: { publicId } })
  const grant = parseSiteAgentHostAuthorization(installation?.hostAuthorization)
  if (!installation || !grant) return hostIdentityDenied()
  const key = SiteAgentHostPublicKey.safeParse(grant.publicKey)
  if (!key.success) return hostIdentityDenied()
  let claims: z.infer<typeof Claims>
  try {
    const verified = await jwtVerify(assertion, await importJWK(key.data, 'RS256'), {
      algorithms: ['RS256'], typ: 'site-agent-host+jwt', issuer: grant.issuer,
      audience: siteAgentHostAudience(publicId), clockTolerance: 2,
    })
    if (verified.protectedHeader.kid !== key.data.kid) return hostIdentityDenied()
    claims = Claims.parse(verified.payload)
  } catch { return hostIdentityDenied() }
  const now = Date.now()
  if (claims.installationId !== publicId || claims.hostOrigin !== grant.issuer
    || claims.tenant !== grant.externalTenantRef || claims.exp - claims.iat > 30
    || claims.exp <= claims.iat || claims.iat * 1000 > now + 2000
    || claims.iat * 1000 < now - 32_000) return hostIdentityDenied()
  const { sponsor } = await prepareSiteAgentHostAuthorization(prisma, admission, grant)
  const token = randomBytes(32).toString('base64url')
  await prisma.$transaction(async (tx) => {
    await lockSiteAgentHostAuthorization(tx, grant.id)
    const row = await tx.siteAgentInstallation.findUnique({
      where: { hostAuthorizationId: grant.id },
      select: { hostAuthorization: true },
    })
    const current = parseSiteAgentHostAuthorization(row?.hostAuthorization)
    if (!current?.enabled || current.revision !== grant.revision) return hostIdentityDenied()
    await consumeSiteAgentSponsor(tx, sponsor)
    await tx.ephemeralAuthToken.deleteMany({
      where: {
        kind: { in: [EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_HANDOFF, EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_ASSERTION] },
        expiresAt: { lt: new Date(now) },
      },
    })
    const assertionDigest = digest(`${grant.id}:${claims.jti}`)
    const expiresAt = new Date(claims.exp * 1000 + 30_000)
    const redeemBefore = new Date(Math.min(now + 15_000, claims.exp * 1000))
    // Retain the assertion nonce beyond its expiry, including clock tolerance.
    await tx.ephemeralAuthToken.create({
      data: {
        kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_ASSERTION,
        lookupKey: assertionDigest,
        subjectId: grant.id,
        expiresAt,
      },
    })
    await tx.ephemeralAuthToken.create({
      data: {
        kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_HANDOFF,
        lookupKey: digest(token),
        subjectId: grant.id,
        expiresAt,
        payload: {
          id: randomUUID(),
          authorizationId: grant.id,
          authorizationRevision: grant.revision,
          assertionDigest,
          externalSubjectRef: claims.sub,
          hostSessionRef: claims.sid,
          redeemBefore: redeemBefore.toISOString(),
        },
      },
    })
  })
  return { token: `nessie-site-host-v1.${token}` }
}

export const redeemSiteAgentHostHandoff = async (prisma: PrismaClient, publicId: string,
  hostOrigin: string, token: string, requestId: string) => prisma.$transaction(async (tx) => {
  if (!/^nessie-site-host-v1\.[A-Za-z0-9_-]{43}$/u.test(token)) return hostIdentityDenied()
  const tokenDigest = digest(token.slice('nessie-site-host-v1.'.length))
  const tokenRow = await tx.ephemeralAuthToken.findUnique({
    where: { kind_lookupKey: { kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_HANDOFF, lookupKey: tokenDigest } },
  })
  const rawPayload = tokenRow?.payload && typeof tokenRow.payload === 'object' && !Array.isArray(tokenRow.payload)
    ? tokenRow.payload as Record<string, unknown>
    : null
  if (!tokenRow || !rawPayload || typeof rawPayload.authorizationId !== 'string'
    || typeof rawPayload.authorizationRevision !== 'number'
    || typeof rawPayload.externalSubjectRef !== 'string'
    || typeof rawPayload.hostSessionRef !== 'string'
    || typeof rawPayload.redeemBefore !== 'string') return hostIdentityDenied()
  const installation = await tx.siteAgentInstallation.findUnique({
    where: { hostAuthorizationId: rawPayload.authorizationId },
  })
  const grant = parseSiteAgentHostAuthorization(installation?.hostAuthorization)
  if (!installation || !grant) return hostIdentityDenied()
  await lockSiteAgentHostAuthorization(tx, grant.id)
  const latestRow = await tx.siteAgentInstallation.findUnique({
    where: { hostAuthorizationId: grant.id },
    select: { hostAuthorization: true },
  })
  const current = parseSiteAgentHostAuthorization(latestRow?.hostAuthorization)
  if (!current?.enabled || current.revision !== rawPayload.authorizationRevision
    || installation.publicId !== publicId || installation.frontendOrigin !== hostOrigin
    || grant.issuer !== hostOrigin || installation.deletedAt) return hostIdentityDenied()
  if (new Date(rawPayload.redeemBefore) <= new Date()) return hostIdentityDenied()
  const consumed = await tx.ephemeralAuthToken.updateMany({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.SITE_AGENT_HOST_HANDOFF,
      lookupKey: tokenDigest,
      consumedAt: null,
    },
    data: { consumedAt: new Date() },
  })
  if (consumed.count !== 1) return hostIdentityDenied()
  const sponsor = AuthorizedActionContextSchema.parse(grant.sponsorOrigin)
  return AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: installation.agentId },
    tenant: { organizationId: installation.organizationId, teamId: installation.teamId }, actionContext: {
      requestId, sessionId: digest(JSON.stringify([
        grant.id, grant.revision, rawPayload.externalSubjectRef, rawPayload.hostSessionRef,
      ])),
      purpose: 'site-agent.host', siteAgentHost: { authorizationId: grant.id, revision: grant.revision,
        externalSubjectRef: rawPayload.externalSubjectRef },
      billingOrigin: { userId: sponsor.actor.actorId, uoaIdentity: sponsor.actionContext.uoaIdentity },
    } })
})
