import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { readUoaTeamDirectory } from './uoa-directory-cache.js'

/** Resolve only a nullable bound-team anchor label; project names remain product-owned. */
export const liveBoundProjectLabel = async (
  prisma: Pick<PrismaClient, 'project'>,
  input: {
    organizationId: string
    projectId: string
    userId: string
    selectedTeamId: string | null
    verifiedTeamIds: readonly string[] | undefined
    uoaIdentity: UoaSessionIdentity | undefined
  },
): Promise<string | null> => {
  const project = await prisma.project.findFirst({
    where: { id: input.projectId, organizationId: input.organizationId },
    select: {
      name: true,
      teams: {
        select: { id: true, externalOrgId: true, externalTeamId: true },
      },
    },
  })
  if (!project) return null
  if (project.name !== null) return project.name
  const identity = input.uoaIdentity
  if (!identity || !input.selectedTeamId || !input.verifiedTeamIds?.includes(identity.teamId)) return null
  const binding = project.teams.find((team) =>
    team.id === input.selectedTeamId
    && team.externalOrgId === identity.organizationId
    && team.externalTeamId === identity.teamId,
  )
  if (!binding?.externalTeamId) return null
  return readUoaTeamDirectory(input.userId)?.entries.find((entry) =>
    entry.organizationId === identity.organizationId && entry.teamId === binding.externalTeamId,
  )?.label ?? null
}
