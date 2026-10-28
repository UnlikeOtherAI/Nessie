import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { importJWK, jwtVerify } from 'jose'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { z } from 'zod'
import { consumeSiteAgentSponsor, hostIdentityDenied, lockSiteAgentHostAuthorization,
  prepareSiteAgentHostAuthorization } from './site-agent-host-authority.js'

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
  const installation = await prisma.siteAgentInstallation.findUnique({ where: { publicId },
    include: { hostAuthorization: true } })
  const grant = installation?.hostAuthorization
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
    const current = await tx.siteAgentHostAuthorization.findUnique({ where: { id: grant.id } })
    if (!current?.enabled || current.revision !== grant.revision) return hostIdentityDenied()
    await consumeSiteAgentSponsor(tx, sponsor)
    await tx.siteAgentHostHandoff.deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
    // Retain the assertion nonce beyond its expiry, including clock tolerance.
    await tx.siteAgentHostHandoff.create({ data: { id: randomUUID(), authorizationId: grant.id,
      authorizationRevision: grant.revision, assertionDigest: digest(`${grant.id}:${claims.jti}`),
      tokenDigest: digest(token), externalSubjectRef: claims.sub, hostSessionRef: claims.sid,
      redeemBefore: new Date(Math.min(now + 15_000, claims.exp * 1000)),
      expiresAt: new Date(claims.exp * 1000 + 30_000) } })
  })
  return { token: `nessie-site-host-v1.${token}` }
}

export const redeemSiteAgentHostHandoff = async (prisma: PrismaClient, publicId: string,
  hostOrigin: string, token: string, requestId: string) => prisma.$transaction(async (tx) => {
  if (!/^nessie-site-host-v1\.[A-Za-z0-9_-]{43}$/u.test(token)) return hostIdentityDenied()
  const tokenDigest = digest(token.slice('nessie-site-host-v1.'.length))
  const row = await tx.siteAgentHostHandoff.findUnique({ where: { tokenDigest },
    include: { authorization: { include: { installation: true } } } })
  if (!row) return hostIdentityDenied()
  const grant = row.authorization, installation = grant.installation
  await lockSiteAgentHostAuthorization(tx, grant.id)
  const current = await tx.siteAgentHostAuthorization.findUnique({ where: { id: grant.id } })
  if (!current?.enabled || current.revision !== row.authorizationRevision
    || installation.publicId !== publicId || installation.frontendOrigin !== hostOrigin
    || grant.issuer !== hostOrigin || installation.deletedAt) return hostIdentityDenied()
  const consumed = await tx.siteAgentHostHandoff.updateMany({ where: { id: row.id, consumedAt: null,
    redeemBefore: { gt: new Date() } }, data: { consumedAt: new Date() } })
  if (consumed.count !== 1) return hostIdentityDenied()
  const sponsor = AuthorizedActionContextSchema.parse(grant.sponsorOrigin)
  return AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: installation.agentId },
    tenant: { organizationId: installation.organizationId, teamId: installation.teamId }, actionContext: {
      requestId, sessionId: digest(JSON.stringify([
        grant.id, grant.revision, row.externalSubjectRef, row.hostSessionRef,
      ])),
      purpose: 'site-agent.host', siteAgentHost: { authorizationId: grant.id, revision: grant.revision,
        externalSubjectRef: row.externalSubjectRef },
      billingOrigin: { userId: sponsor.actor.actorId, uoaIdentity: sponsor.actionContext.uoaIdentity },
    } })
})
