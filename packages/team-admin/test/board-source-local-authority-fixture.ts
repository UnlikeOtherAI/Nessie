import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { AT_REST_SECRET_PURPOSE, captureHumanAuthorityReference, createUoaHumanAdmission,
  sealSecret, toEncryptionKeyRing, type EncryptionKeyRingInput } from '@nessie/runtime'

/** Explicit local-owner fixture construction, never a production legacy adoption path. */
export const seedLocalBoardSourceAuthority = async (
  prisma: PrismaClient,
  input: { connectionId: string; projectId: string; userId: string; encryption: EncryptionKeyRingInput },
) => {
  const connection = await prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: input.connectionId },
    include: { organization: true, owner: true } })
  assert.equal(connection.organization.externalOrgId, null)
  assert.equal(connection.owner.uoaSub, null)
  assert.equal(connection.ownerUserId, input.userId)
  const project = await prisma.project.findUniqueOrThrow({ where: { id: input.projectId } })
  const legacyTeams = project.teamId ? [] : await prisma.team.findMany({
    where: { projectId: project.id }, orderBy: { id: 'asc' }, take: 2,
  })
  assert.ok(legacyTeams.length <= 1, 'Local fixture must have one unambiguous owning team')
  const existingTeam = project.teamId ? await prisma.team.findUniqueOrThrow({ where: { id: project.teamId } })
    : legacyTeams[0]
  const team = existingTeam ?? await prisma.team.create({ data: { projectId: project.id, name: 'Local source team' } })
  if (!project.teamId) await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.upsert({ where: { teamId_userId: { teamId: team.id, userId: input.userId } },
    create: { teamId: team.id, userId: input.userId }, update: {} })
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId: project.id, userId: input.userId } },
    create: { projectId: project.id, userId: input.userId }, update: {} })
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
    tenant: { organizationId: connection.organizationId, teamId: team.id }, actionContext: { requestId: 'local-source' } })
  const credentials = { accessTokenCiphertext: sealSecret(input.encryption, 'synthetic-provider-token',
    AT_REST_SECRET_PURPOSE.boardSourceCredential), keyVersion: toEncryptionKeyRing(input.encryption).activeVersion }
  await prisma.boardSourceConnection.update({ where: { id: connection.id }, data: { selectedTeamId: team.id } })
  const epoch = connection.currentAuthorityEpochId ? await prisma.boardSourceAuthorityEpoch.update({
    where: { id: connection.currentAuthorityEpochId }, data: credentials })
    : await prisma.boardSourceAuthorityEpoch.create({ data: { connectionId: connection.id,
      organizationId: connection.organizationId, teamId: team.id, ownerUserId: input.userId,
      authorizerOrigin: captureHumanAuthorityReference(actor), ...credentials } })
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  return { humanAuthority: createUoaHumanAdmission(prisma, { settings: null }), authorityEpochId: epoch.id }
}
