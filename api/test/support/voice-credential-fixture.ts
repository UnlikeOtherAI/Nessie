import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'

export type VoiceCredentialSeed = {
  installationId: string
  organizationId: string
  projectId: string
  sessionId: string
  teamId: string
  userId: string
}

/** Only successful fixtures are removed; failures retain their exact row IDs. */
export const withVoiceCredentialSeed = async (
  run: (prisma: PrismaClient, seeded: VoiceCredentialSeed) => Promise<void>,
): Promise<void> => {
  const prisma = new PrismaClient()
  const seeded = {
    installationId: randomUUID(), organizationId: randomUUID(), projectId: randomUUID(),
    sessionId: randomUUID(), teamId: randomUUID(), userId: randomUUID(),
  }
  try {
    await prisma.organization.create({
      data: { id: seeded.organizationId, name: `voice-cred ${seeded.organizationId}` },
    })
    await prisma.user.create({ data: {
      displayName: 'Voice caller', email: `caller-${seeded.userId}@voice.test`, id: seeded.userId,
    } })
    await prisma.organizationMember.create({
      data: { organizationId: seeded.organizationId, role: 'owner', userId: seeded.userId },
    })
    await prisma.project.create({
      data: { id: seeded.projectId, name: 'P', organizationId: seeded.organizationId },
    })
    await prisma.team.create({ data: { id: seeded.teamId, name: 'T', projectId: seeded.projectId } })
    await prisma.voiceInstallation.create({ data: {
      id: seeded.installationId, organizationId: seeded.organizationId, platform: 'ios', userId: seeded.userId,
    } })
    await prisma.refreshToken.create({ data: {
      expiresAt: new Date(Date.now() + 86_400_000), familyId: randomUUID(), providerId: 'local',
      providerType: 'password', sessionId: seeded.sessionId,
      tokenHash: `hash-${seeded.sessionId}`, userId: seeded.userId,
    } })
    await run(prisma, seeded)
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId: seeded.userId } })
      await tx.voiceDeviceCredential.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.voiceInstallation.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.uoaAssuranceCredential.deleteMany({ where: { organizationId: `uoa-${seeded.organizationId}` } })
      await tx.organizationMember.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.organization.delete({ where: { id: seeded.organizationId } })
      await tx.user.delete({ where: { id: seeded.userId } })
    })
  } catch (error) {
    console.error('Retained voice credential fixture:', JSON.stringify(seeded))
    throw error
  } finally {
    await prisma.$disconnect()
  }
}

export const bindVoiceCredentialSeed = async (prisma: PrismaClient, seeded: VoiceCredentialSeed) => {
  const identity = { subject: `subject-${seeded.userId}`, organizationId: `uoa-${seeded.organizationId}`,
    teamId: `uoa-${seeded.teamId}`, tokenVersion: 4, assuranceCredentialId: randomUUID() }
  await prisma.organization.update({ where: { id: seeded.organizationId },
    data: { externalOrgId: identity.organizationId, name: null } })
  await prisma.team.update({ where: { id: seeded.teamId },
    data: { externalOrgId: identity.organizationId, externalTeamId: identity.teamId, name: null } })
  await prisma.user.update({ where: { id: seeded.userId },
    data: { uoaSub: identity.subject, email: null, displayName: null } })
  await prisma.uoaAssuranceCredential.create({ data: {
    id: identity.assuranceCredentialId, assuranceId: randomUUID(), subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    clientDomain: 'nessie.example', ciphertext: 'unused', iv: 'unused', authTag: 'unused',
    expiresAt: new Date(Date.now() + 300_000),
  } })
  await prisma.productAccountLink.create({ data: {
    organizationId: seeded.organizationId, userId: seeded.userId, productSlug: 'nessie',
    status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
  } })
  return identity
}
