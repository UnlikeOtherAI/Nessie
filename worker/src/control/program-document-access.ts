import type { Prisma } from '@prisma/client'
import { parseAgentAccessCredentialTeams } from '@nessie/db'
import { resolveScopedSetting } from '@nessie/runtime'
import { AGENT_PAIRING_SETTING_KEY, agentPairingAllowed } from '@nessie/schemas'

/** The caller separately consumes fresh human authority for this exact team on each batch. */
export async function programMayWriteDocuments(db: Prisma.TransactionClient, id: string, organizationId: string,
  teamId: string, userId: string | null) {
  if (!userId) return false
  const credential = await db.agentAccessCredential.findFirst({ where: {
    id, userId, revokedAt: null, expiresAt: { gt: new Date() }, scopes: { has: 'documents_write' },
    NOT: { blockedOrgIds: { has: organizationId } },
  }, select: { allTeams: true, teamId: true, teams: true, tokenVersion: true, user: { select: { tokenVersion: true } } } })
  const reachesTeam = credential
    ? (credential.allTeams || credential.teamId === teamId
      || parseAgentAccessCredentialTeams(credential.teams).some((entry) => entry.teamId === teamId))
    : false
  if (!credential || !reachesTeam || credential.tokenVersion !== credential.user.tokenVersion) return false
  const setting = await resolveScopedSetting(db, { organizationId, teamId, userId }, AGENT_PAIRING_SETTING_KEY)
  return agentPairingAllowed(setting.value)
}
