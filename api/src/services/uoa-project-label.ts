import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaTeamDirectory } from './auth.js'

export type UoaDirectoryReader = typeof loadUoaTeamDirectory

/** Resolve only a nullable bound-team anchor label; project names remain product-owned. */
export const liveBoundProjectLabel = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    projectId: string
    userId: string
    selectedTeamId: string | null
    verifiedLocalTeamIds: readonly string[] | undefined
    uoaIdentity: UoaSessionIdentity | undefined
  },
  readDirectory: UoaDirectoryReader = loadUoaTeamDirectory,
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
  if (!identity || !input.selectedTeamId || !input.verifiedLocalTeamIds?.includes(input.selectedTeamId)) return null
  const binding = project.teams.find((team) =>
    team.id === input.selectedTeamId
    && team.externalOrgId === identity.organizationId
    && team.externalTeamId === identity.teamId,
  )
  if (!binding?.externalTeamId) return null
  const directory = await readDirectory(prisma, input.userId, {
    providerType: 'uoa',
    organizationId: input.organizationId,
    identity,
  }, {})
  return directory.uoaTeams?.find((entry) =>
    entry.organizationId === identity.organizationId && entry.teamId === binding.externalTeamId,
  )?.label ?? null
}
