import { randomUUID } from 'node:crypto'
import { resolveScopedSetting } from '@nessie/runtime'
import {
  AGENT_PAIRING_SETTING_KEY, agentPairingAllowed, AuthorizedActionContextSchema, type AuthorizedActionContext,
} from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { connectionTeamDisplayNames, type AgentConnectionTeam } from '../mcp-agent/agent-teams.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from '../uoa-selected-team-admission.js'
import { productCallerId } from './caller.js'
import type { ProductProofs } from './proofs.js'

export type ProductRefusal = { ok: false; status: 401 | 403 | 503; code: string; message: string }

export type ProductPerson =
  | { ok: true; actorContext: AuthorizedActionContext; team: AgentConnectionTeam }
  | ProductRefusal

// The calling product shows these to the person as they are.
const refuse = (code: string, message: string): ProductRefusal => ({ ok: false, status: 403, code, message })

/**
 * The Nessie account and team the proofs name, with the roles UnlikeOtherAI gives them right now.
 *
 * Neither is created here: an account and a team come into being when somebody opens Nessie. The pass
 * proves who asked, up to five minutes ago; whether they still belong to the team is asked again.
 */
export const admitProductPerson = async (
  prisma: PrismaClient,
  input: { product: string; proofs: ProductProofs },
  authorize: typeof authorizeUoaRequest,
): Promise<ProductPerson> => {
  const { identity, tool } = input.proofs
  const [user, organization] = await Promise.all([
    prisma.user.findUnique({ where: { uoaSub: identity.subject }, select: { id: true } }),
    prisma.organization.findUnique({ where: { externalOrgId: identity.organizationId }, select: { id: true } }),
  ])
  if (!user) {
    return refuse('PRODUCT_PERSON_UNKNOWN',
      'You have not used Nessie yet. Open Nessie, sign in with the same UnlikeOtherAI account, and try again.')
  }
  const team = organization && await prisma.team.findFirst({
    where: { externalOrgId: identity.organizationId, externalTeamId: identity.teamId, systemManaged: false,
      project: { organizationId: organization.id, deletedAt: null } },
    select: { id: true, name: true, projectId: true },
  })
  if (!organization || !team) {
    return refuse('PRODUCT_TEAM_UNKNOWN',
      'This team has not used Nessie yet. Open the team in Nessie once and try again.')
  }

  const scope = { organizationId: organization.id, teamId: team.id, userId: user.id }
  const pairing = await resolveScopedSetting(prisma, scope, AGENT_PAIRING_SETTING_KEY)
  if (!agentPairingAllowed(pairing.value)) {
    return refuse('PRODUCT_ACCESS_DISABLED',
      'Your organisation does not let other programs into Nessie. An organisation admin can change that in Nessie.')
  }

  const authorization = await authorize(identity.organizationId, identity)
  if (authorization.status === 'unavailable') {
    return { ok: false, status: 503, code: 'UOA_AUTHORIZATION_UNAVAILABLE',
      message: 'UnlikeOtherAI could not verify your access. Please retry.' }
  }
  if (authorization.status !== 'allowed'
    || !await admitsUoaSelectedTeam(prisma,
      { ...scope, externalOrganizationId: identity.organizationId }, authorization)) {
    return refuse('PRODUCT_TEAM_ACCESS_DENIED', 'You do not have access to this team in Nessie.')
  }

  const names = tool === 'nessie_team_list' ? await connectionTeamDisplayNames(prisma, [team.id], organization.id) : null
  return {
    ok: true,
    actorContext: AuthorizedActionContextSchema.parse({
      actionContext: {
        agentCredentialId: productCallerId(input.product),
        effectiveUserId: user.id,
        requestId: randomUUID(),
        uoaIdentity: identity,
        uoaTeamRoles: authorization.teamRoles ?? {},
      },
      actor: { actorId: user.id, actorType: 'user', roles: [authorization.role] },
      tenant: { organizationId: organization.id, projectId: team.projectId, teamId: team.id },
    }),
    team: { home: true, name: names?.get(team.id) ?? team.name ?? identity.teamId, projectId: team.projectId,
      publicId: identity.teamId, teamId: team.id, uoaIdentity: identity },
  }
}
