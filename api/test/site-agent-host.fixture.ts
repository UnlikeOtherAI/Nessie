import { randomUUID } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import type { HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityReceipt } from '@nessie/runtime'
import { configureSiteAgentHostIdentity } from '../src/services/site-agent-host-authority.js'
import { issueSiteAgentHostHandoff, redeemSiteAgentHostHandoff,
  SiteAgentHostPublicKey, siteAgentHostAudience } from '../src/services/site-agent-host-handoff.js'
import { fixture, ORIGIN } from './site-agent-pilot-fixture.js'

export const hostFixture = async () => {
  const f = await fixture()
  f.answer({ reply: '', action: { name: 'page_click', arguments: { ref: 'r1' } } })
  const sponsor = structuredClone(f.actors[0]!)
  sponsor.actionContext.uoaIdentity!.assuranceCredentialId = randomUUID()
  let admitted = true
  const decide = (): HumanAuthorityDecision => admitted ? { status: 'allowed', recheckBy: null,
    entitlements: { kind: 'uoa', organizationId: sponsor.tenant.organizationId, userId: sponsor.actor.actorId,
      organizationRole: 'admin', teamIds: [sponsor.tenant.teamId!],
      teamRoles: { [sponsor.actionContext.uoaIdentity!.teamId]: 'admin' } } }
    : { status: 'denied', interactionRequired: true }
  const admission: HumanAuthorityAdmission = Object.assign(async () => decide(), {
    prepare: async () => ({ decision: decide(), receipt: {} as HumanAuthorityReceipt }),
    consume: async () => decide(),
  })
  const keys = await generateKeyPair('RS256')
  const publicKey = SiteAgentHostPublicKey.parse({ ...await exportJWK(keys.publicKey),
    kid: 'test-key', alg: 'RS256', use: 'sig' })
  const tenant = 'tenant_opaque_kilomayo'
  await configureSiteAgentHostIdentity(f.prisma, admission, sponsor, f.installation.id,
    { publicKey, externalTenantRef: tenant, enabled: true })
  const assertion = async (overrides: Record<string, string | number> = {}) => {
    const now = Math.floor(Date.now() / 1000)
    return new SignJWT({ iss: ORIGIN, aud: siteAgentHostAudience(f.installation.publicId),
      sub: 'person_opaque_00000001', sid: 'session_opaque_0000001', tenant,
      installationId: f.installation.publicId, hostOrigin: ORIGIN, jti: randomUUID(),
      iat: now, exp: now + 30, ...overrides })
      .setProtectedHeader({ alg: 'RS256', typ: 'site-agent-host+jwt', kid: publicKey.kid }).sign(keys.privateKey)
  }
  const issue = async (overrides?: Record<string, string | number>) =>
    issueSiteAgentHostHandoff(f.prisma, admission, f.installation.publicId, await assertion(overrides))
  const redeem = (token: string, origin = ORIGIN) => redeemSiteAgentHostHandoff(f.prisma,
    f.installation.publicId, origin, token, randomUUID())
  const deps = { ...f.deps, humanAuthority: admission }
  return { ...f, sponsor, admission, publicKey, tenant, assertion, issue, redeem, deps,
    revoke: () => { admitted = false } }
}

