import type { Prisma, PrismaClient } from '@prisma/client'
import { ObservedLocalModelSchema } from '@nessie/schemas'
import { z } from 'zod'
import { rosterRequest, requireSettings } from './uoa-org-request.js'

type Database = PrismaClient | Prisma.TransactionClient
type Scope = { organizationId: string; teamId: string }
type Host = { cliEngine: string | null; cliProfileId: string | null; executorId: string | null; inventory: unknown }
const approval = z.object({ allowed: z.literal(true), grant: z.string().uuid() })
const snapshot = z.object({ cliTeamGrant: z.string().uuid(), uoaTeamGrant: z.string().uuid() })
const ownPlanSnapshot = z.object({ ownPlanForTeam: z.literal(true), uoaTeamGrant: z.string().uuid() })

/** Live, exact-team operator approval. A grant generation is a revocation fence, never a bearer. */
export async function readTeamCodexApproval(db: Database, scope: Scope): Promise<string | null> {
  const team = await db.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
    select: { externalTeamId: true, externalOrgId: true, project: { select: {
      organization: { select: { externalOrgId: true } } } } } })
  if (!team?.externalOrgId || !team.externalTeamId
    || team.externalOrgId !== team.project.organization.externalOrgId) return null
  try {
    const response = await rosterRequest(requireSettings(),
      `/domain/teams/${encodeURIComponent(team.externalTeamId)}/nessie-inference`,
      { method: 'GET', query: { org_id: team.externalOrgId } }, {})
    return approval.safeParse(response).data?.grant ?? null
  } catch { return null }
}

/** Only the signed inventory for this named API profile can contribute local consent. */
export function teamCodexProfile(host: Host, selection: { modelName: string; manifestDigest: string }): string | null {
  if (!host.executorId || host.cliEngine !== 'codex' || !host.cliProfileId
    || selection.modelName !== 'cli:codex:' + host.cliProfileId) return null
  const inventory = ObservedLocalModelSchema.array().safeParse(host.inventory)
  return inventory.data?.find(model => model.name === selection.modelName
    && model.manifestDigest === selection.manifestDigest && model.cliEngine === 'codex'
    && model.cliEngineState === 'ready' && !model.inferenceSource)?.cliTeamGrant ?? null
}

/**
 * The computer owner's own Codex sign-in, never an added account. It answers for a
 * team agent only where that agent's owner said so for that one agent.
 */
export const isOwnCodexHost = (host: Pick<Host, 'cliEngine' | 'cliProfileId'>, modelName: string): boolean =>
  host.cliEngine === 'codex' && !host.cliProfileId && modelName === 'cli:codex'

/**
 * Two grants, both kept on that agent's binding: the team's own approval for shared inference
 * (`live`, the exact generation it was chosen under), and the owner's yes for this one agent
 * (`ownPlanForTeam`). Whether Codex is on and signed in right now is said separately, so a
 * signed-out Codex never reads as a missing permission.
 */
export const ownCodexAllowsTeam = (host: Pick<Host, 'cliEngine' | 'cliProfileId'>,
  binding: { modelName: string; capabilitySnapshot: unknown }, live: string | null | undefined): boolean => {
  const saved = ownPlanSnapshot.safeParse(binding.capabilitySnapshot)
  return isOwnCodexHost(host, binding.modelName) && saved.success && saved.data.uoaTeamGrant === live
}

export async function teamCodexPairingMatches(db: Database,
  input: Scope & { ownerUserId: string; executorId: string }) {
  const team = await db.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalTeamId: true } })
  if (!team?.externalTeamId) return false
  return Boolean(await db.executor.findFirst({ where: { id: input.executorId, organizationId: input.organizationId,
    pairingOwnerUserId: input.ownerUserId, removedAt: null, status: { not: 'revoked' },
    pairingTeamId: { in: [input.teamId, team.externalTeamId] } }, select: { id: true } }))
}

export function teamCodexGrantsMatch(host: Host,
  binding: { modelName: string; manifestDigest: string; capabilitySnapshot: unknown },
  live: string | null | undefined) {
  const saved = snapshot.safeParse(binding.capabilitySnapshot)
  return saved.success && saved.data.uoaTeamGrant === live
    && saved.data.cliTeamGrant === teamCodexProfile(host, binding)
}
