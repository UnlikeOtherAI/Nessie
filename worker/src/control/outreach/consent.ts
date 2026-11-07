import type { PrismaClient } from '@prisma/client'
import { createDeepCrmHumanCall, type DeepCrmHumanConnection,
  type DeepCrmHumanToolCaller } from '@nessie/mcp-manage'
import type { PreparedSavedActorAuthority } from '@nessie/runtime'
import type { NewsletterConsent } from '@nessie/schemas'
import { CustomerProviderError, customerProviderForAuthority,
  type CustomerSecretResolver, type OutreachClaim } from '@nessie/team-admin'

import type { OutreachEpoch } from './authority.js'

export type OutreachConsentReader = (input: {
  authority: PreparedSavedActorAuthority
  claims: readonly OutreachClaim[]
  epoch: OutreachEpoch
}) => Promise<ReadonlyMap<string, NewsletterConsent | null>>

/** Fresh CRM reads as the re-admitted sender, without the UI's record cache. */
export const createOutreachConsentReader = (deps: {
  prisma: PrismaClient
  deepCrm: DeepCrmHumanConnection
  secretResolver: CustomerSecretResolver
  callTool?: DeepCrmHumanToolCaller
}): OutreachConsentReader => async ({ authority, claims, epoch }) => {
  const actor = authority.actorContext
  if (authority.decision.status !== 'allowed' || !actor) {
    throw new CustomerProviderError('UNAUTHORIZED', 'The original sender could not be verified.')
  }
  const authorities = await deps.prisma.commsCrmAuthority.findMany({ where: {
    id: { in: [...new Set(claims.flatMap((claim) => claim.authorityId ? [claim.authorityId] : []))] },
    organizationId: epoch.organizationId, teamId: epoch.teamId,
  } })
  const current = new Map(authorities.map((row) => [row.id, row]))
  const providers = new Map<string, Awaited<ReturnType<typeof customerProviderForAuthority>>>()
  const consent = new Map<string, NewsletterConsent | null>()
  for (const claim of claims) {
    const mapping = claim.authorityId ? current.get(claim.authorityId) : undefined
    if (!mapping || !claim.providerRecordId) {
      throw new CustomerProviderError('UNAUTHORIZED', 'The recipient no longer names this team’s CRM.')
    }
    let provider = providers.get(mapping.id)
    if (!provider) {
      provider = await customerProviderForAuthority({ authority: mapping, secretResolver: deps.secretResolver,
        deepCrmCall: (team) => createDeepCrmHumanCall({ connection: deps.deepCrm, team, callTool: deps.callTool,
          viewer: { requestId: actor.actionContext.requestId, uoaIdentity: actor.actionContext.uoaIdentity,
            userId: epoch.userId } }) })
      providers.set(mapping.id, provider)
    }
  }
  const pending = [...claims]
  const read = async () => {
    for (let claim = pending.shift(); claim; claim = pending.shift()) {
      const record = await providers.get(claim.authorityId!)!.get(claim.providerRecordId!)
      consent.set(claim.id, record?.marketingConsent ?? null)
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, claims.length) }, read))
  return consent
}
