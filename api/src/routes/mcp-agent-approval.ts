import type { FastifyReply } from 'fastify'
import type { AgentAccessScope } from '@prisma/client'
import { isSelectedTeam } from '@nessie/db'
import { loadLedgerIdentitySettings, resolveScopedSetting } from '@nessie/runtime'
import { readMemberSupervision } from '@nessie/team-admin'
import {
  AGENT_PAIRING_SETTING_KEY,
  agentPairingAllowed,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

// Read once at startup, exactly as the runtime signer is: whether this
// deployment signs Ledger calls is never a per-request decision.
const ledgerSigningConfigured = loadLedgerIdentitySettings() !== null

/**
 * What must hold before a person may lend their account to a program, and the
 * tenant the credential will be scoped to.
 *
 * One function for both ways a program asks — a device code typed on the
 * Programs page, or ChatGPT or Claude arriving at the consent screen — because
 * they are the same decision, and a rule enforced on one and forgotten on the
 * other is a bypass. Sends the refusal itself and returns null; a refusal to
 * *allow* never blocks *refusing*, which is always permitted.
 */
export const resolveAgentApprovalTenant = async (
  deps: Pick<RouteDeps, 'prisma'>,
  actorContext: AuthorizedActionContext,
  decision: { approve: boolean; scopes: readonly AgentAccessScope[] },
  reply: FastifyReply,
): Promise<{ projectId: string; teamId: string | null } | null> => {
  // One team, decided once.
  //
  // The tenant's team and the action context's are not always both present,
  // and reading the setting from one while minting the credential against the
  // other is a bypass: a team that locked pairing off would be skipped by the
  // resolve and then be the team the credential is scoped to.
  const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId ?? null
  const projectId = actorContext.tenant.projectId
  if (!decision.approve) return { projectId: projectId ?? '', teamId }

  if (
    actorContext.actor.actorType === 'user'
    && isSelectedTeam(teamId)
    && await readMemberSupervision(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    })
  ) {
    sendApiError(
      reply,
      403,
      'SUPERVISED_MEMBER',
      "This is for the team's admins. Ask one of them to do it.",
    )
    return null
  }

  // Is pairing allowed for this person at all?
  //
  // Checked on approval rather than when the program starts asking on purpose:
  // the organisation's answer depends on who is approving, and nobody is signed
  // in when an agent starts a device request or a client starts an
  // authorization. Refusing here is also the only refusal that matters — a
  // request that is never approved mints nothing.
  const pairing = await resolveScopedSetting(
    deps.prisma,
    {
      organizationId: actorContext.tenant.organizationId,
      teamId,
      userId: actorContext.actor.actorId,
    },
    AGENT_PAIRING_SETTING_KEY,
  )
  if (!agentPairingAllowed(pairing.value)) {
    sendApiError(
      reply,
      403,
      'AGENT_PAIRING_DISABLED',
      pairing.lockedAtScope === 'organization'
        ? 'Pairing outside agents is turned off for this organisation.'
        : pairing.lockedAtScope === 'team'
          ? 'Pairing outside agents is turned off for your team.'
          : 'Pairing outside agents is turned off for your account.',
    )
    return null
  }

  // A team is required, not optional.
  //
  // Attribution here is scoped by project AND team — the knowledge indexer
  // refuses a version whose origin carries no team, so a credential minted
  // without one can read documents but fails the moment it writes any. The
  // same requirement the scheduled-trigger route already states, and for the
  // same reason: refuse now, while there is somebody to tell, rather than at
  // every use.
  if (!teamId || !projectId) {
    sendApiError(
      reply,
      400,
      'AGENT_ACCESS_TEAM_REQUIRED',
      'Pairing an agent needs an active project and team. Pick one, then approve again.',
    )
    return null
  }

  // A signing deployment cannot let an agent write documents without an
  // identity to sign the indexing that follows: the tool would report success
  // and the embedding would fail later, in the background, where nobody is
  // looking. Refuse now, while there is somebody to tell — the same refusal
  // the scheduled-trigger create route makes, for the same reason.
  const writesDocuments = decision.scopes.some((scope) => scope.startsWith('documents_'))
  if (writesDocuments && ledgerSigningConfigured && !actorContext.actionContext.uoaIdentity) {
    sendApiError(
      reply,
      400,
      'AGENT_ACCESS_UOA_IDENTITY_REQUIRED',
      'Granting document access needs an UnlikeOtherAI SSO session. Sign in through SSO and approve again.',
    )
    return null
  }

  return { projectId, teamId }
}
