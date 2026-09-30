import type { PrismaClient } from '@prisma/client'
import {
  attributionFromActorContext, freshTeamAuthority, loadUoaDelegatedIdentitySettings, readUoaOrgMe,
  type UoaOrgRequestDeps,
  type LedgerAttribution,
} from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  UoaSessionIdentity,
} from '@nessie/schemas'

import { parseUoaTeamDirectoryPayload } from './uoa-team-directory.js'

export type BillingTeamPrisma = Pick<
  PrismaClient,
  'productAccountLink' | 'team'
>

export type BillingTeam = {
  attribution: LedgerAttribution
  sessionIdentity: UoaSessionIdentity & { tokenVersion: number }
  internalOrganizationId: string
  internalTeamId: string
  organizationName: string
  teamName: string
  externalOrgId: string
  externalTeamId: string
}

export class BillingTeamError extends Error {
  constructor(
    public readonly code:
      | 'BILLING_CONTEXT_MISMATCH'
      | 'BILLING_SSO_REQUIRED',
    message: string,
  ) {
    super(message)
    this.name = 'BillingTeamError'
  }
}

/** Billing always follows the same independently refreshed original human Team. */
export const resolveBillingTeam = async (
  _prisma: BillingTeamPrisma,
  actorContext: AuthorizedActionContext,
  deps: UoaOrgRequestDeps = {},
): Promise<BillingTeam> => {
  const original = await freshTeamAuthority()
  const { scope, uoaIdentity } = original
  if (scope.principalKind !== 'user' || !uoaIdentity || uoaIdentity.tokenVersion === null) {
    throw new BillingTeamError('BILLING_SSO_REQUIRED',
      'Sign in with UnlikeOtherAI SSO and select a team before viewing billing.')
  }
  const selected = actorContext.actionContext.uoaIdentity
  if (actorContext.actor.actorType !== 'user' || actorContext.actor.actorId !== scope.principalId
    || actorContext.tenant.organizationId !== scope.organizationId || actorContext.tenant.teamId !== scope.teamId
    || actorContext.actionContext.sessionId !== scope.authorityRef || !selected
    || selected.subject !== uoaIdentity.subject || selected.organizationId !== uoaIdentity.organizationId
    || selected.teamId !== uoaIdentity.teamId || selected.tokenVersion !== uoaIdentity.tokenVersion) {
    throw new BillingTeamError('BILLING_CONTEXT_MISMATCH',
      'Your signed SSO team does not match the active Nessie team. Sign in again for this team.')
  }
  const settings = loadUoaDelegatedIdentitySettings()
  if (!settings) throw new BillingTeamError('BILLING_SSO_REQUIRED', 'Live UnlikeOtherAI identity is unavailable.')
  const directory = parseUoaTeamDirectoryPayload(await readUoaOrgMe(settings, uoaIdentity, deps), settings.authBaseUrl)
  await freshTeamAuthority()
  const team = directory?.entries.find((row) => row.organizationId === uoaIdentity.organizationId
    && row.teamId === uoaIdentity.teamId)
  if (!team?.orgName) throw new BillingTeamError('BILLING_CONTEXT_MISMATCH',
    'The live organisation and Team labels are unavailable.')
  return {
    attribution: attributionFromActorContext(actorContext, { systemComponent: 'billing-dashboard' }),
    sessionIdentity: { ...uoaIdentity, tokenVersion: uoaIdentity.tokenVersion },
    internalOrganizationId: scope.organizationId, internalTeamId: scope.teamId,
    organizationName: team.orgName, teamName: team.label,
    externalOrgId: uoaIdentity.organizationId, externalTeamId: uoaIdentity.teamId,
  }
}
