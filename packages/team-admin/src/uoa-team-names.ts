import {
  loadUoaDelegatedIdentitySettings, readUoaOrgMe, UoaOrgRequestRejectedError,
  type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { z } from 'zod'

const CurrentDirectory = z.object({ org: z.object({
  org_id: z.string(), teams: z.array(z.string()),
  team_directory: z.array(z.object({ teamId: z.string(), orgId: z.string(),
    name: z.string(), orgName: z.string() })),
}) })

export type TeamNameDeps = Omit<UoaOrgRequestDeps, 'subjectAssertion'> & {
  settings?: UoaDelegatedIdentitySettings | null
}

/**
 * The selected team's and organisation's current names, read live from the
 * subject's own UOA team directory (authorized across product origins) and
 * never stored: UnlikeOtherAI owns both. Null when the subject is not a
 * current member of exactly that team; an outage throws so callers retry.
 */
export const readUoaTeamNames = async (
  input: { organizationId: string | null; teamId: string; identity?: UoaSessionIdentity },
  deps: TeamNameDeps = {},
): Promise<{ teamName: string; orgName: string } | null> => {
  if (!input.organizationId || !input.identity || input.identity.organizationId !== input.organizationId
    || input.identity.teamId !== input.teamId) return null
  const tokenVersion = input.identity.tokenVersion
  if (tokenVersion === null || !input.identity.assuranceCredentialId) return null
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) return null
  let payload: unknown
  try {
    // The original proof must already name this selected team's stable reference.
    payload = await readUoaOrgMe(settings, { ...input.identity, tokenVersion }, deps)
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) return null
    throw error
  }
  const parsed = CurrentDirectory.safeParse(payload)
  if (!parsed.success || parsed.data.org.org_id !== input.organizationId
    || !parsed.data.org.teams.includes(input.teamId)) return null
  const team = parsed.data.org.team_directory.find((row) => row.teamId === input.teamId
    && row.orgId === input.organizationId)
  return team ? { teamName: team.name.trim(), orgName: team.orgName.trim() } : null
}
