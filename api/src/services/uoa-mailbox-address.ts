import {
  loadUoaDelegatedIdentitySettings, readUoaOrgMe, UoaOrgRequestRejectedError,
  type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps,
} from '@nessie/runtime'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { z } from 'zod'

const CurrentDirectory = z.object({ org: z.object({
  org_id: z.string(), teams: z.array(z.string()),
  team_directory: z.array(z.object({ teamId: z.string(), orgId: z.string(),
    slug: z.string().trim().min(1), orgSlug: z.string().trim().min(1),
    name: z.string(), orgName: z.string() })),
}) })

type AddressDeps = Omit<UoaOrgRequestDeps, 'subjectAssertion'> & {
  settings?: UoaDelegatedIdentitySettings | null
}

/** The subject's current team directory is authorized across product origins. */
export const resolveUoaMailboxTeamAddress = async (
  input: { organizationId: string | null; teamId: string; identity?: UoaSessionIdentity },
  deps: AddressDeps = {},
): Promise<{ teamSlug: string; orgSlug: string; teamName: string; orgName: string } | null> => {
  if (!input.organizationId || !input.identity || input.identity.organizationId !== input.organizationId) return null
  const tokenVersion = input.identity.tokenVersion
  if (tokenVersion === null) return null
  const settings = deps.settings === undefined ? loadUoaDelegatedIdentitySettings() : deps.settings
  if (!settings) return null
  let payload: unknown
  try {
    // The team id comes from the selected team's stable product reference.
    // UOA revalidates that exact team's ACTIVE membership and credential epoch.
    payload = await readUoaOrgMe(settings, { ...input.identity, teamId: input.teamId, tokenVersion }, deps)
  } catch (error) {
    if (error instanceof UoaOrgRequestRejectedError) return null
    throw error
  }
  const parsed = CurrentDirectory.safeParse(payload)
  if (!parsed.success || parsed.data.org.org_id !== input.organizationId
    || !parsed.data.org.teams.includes(input.teamId)) return null
  const team = parsed.data.org.team_directory.find((row) => row.teamId === input.teamId
    && row.orgId === input.organizationId)
  return team ? { teamSlug: team.slug, orgSlug: team.orgSlug, teamName: team.name, orgName: team.orgName } : null
}
