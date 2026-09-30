import { getOrgPolicy, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { isAdminRole } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

export type PolicySeedClient = Pick<PrismaClient, '$queryRaw' | 'policyBinding' | 'policyRule'>
export type PolicySeedResult = { bindingsCreated: number; rulesCreated: number }
const resultSchema = z.object({ rulesCreated: z.number().int().nonnegative(),
  bindingsCreated: z.number().int().nonnegative() }).strict()

/** Compiled defaults are installed by the original live administrator through fixed POLICY only. */
export const seedDefaultPolicies = async (
  _tx: PolicySeedClient, organizationId: string, createdBy: string,
): Promise<PolicySeedResult> => {
  const original = await freshTeamAuthority()
  if (original.scope.organizationId !== organizationId || original.scope.principalId !== createdBy
    || original.scope.authorityKind !== 'human_session' || !isAdminRole(original.organizationRole)) {
    throw new TeamScopeError('The original policy administrator is required.')
  }
  const result = resultSchema.parse(await getOrgPolicy().ensureOrganizationDefaults(original.control, {}))
  const current = await freshTeamAuthority()
  if (!isAdminRole(current.organizationRole)) throw new TeamScopeError('The original policy administrator changed.')
  return result
}
