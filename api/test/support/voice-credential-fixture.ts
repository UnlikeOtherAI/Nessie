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
  options: { bound?: boolean } = {},
): Promise<void> => {
  const prisma = new PrismaClient()
  const seeded = {
    installationId: randomUUID(), organizationId: randomUUID(), projectId: randomUUID(),
    sessionId: randomUUID(), teamId: randomUUID(), userId: randomUUID(),
  }
  const bound = options.bound === true
  try {
    const identity = {
      subject: `voice-subject-${seeded.userId}`,
      organizationId: `uoa-${seeded.organizationId}`,
      teamId: `voice-team-${seeded.teamId}`,
      tokenVersion: 4,
    }
    await prisma.organization.create({
      data: {
        id: seeded.organizationId,
        name: bound ? null : `voice-cred ${seeded.organizationId}`,
        externalOrgId: bound ? identity.organizationId : null,
      },
    })
    await prisma.user.create({ data: {
      displayName: bound ? null : 'Voice caller',
      email: bound ? null : `caller-${seeded.userId}@voice.test`,
      id: seeded.userId,
      uoaSub: bound ? identity.subject : null,
    } })
    if (bound) {
      await prisma.organizationPrincipal.create({
        data: {
          organizationId: seeded.organizationId,
          userId: seeded.userId,
          uoaSub: identity.subject,
        },
      })
    } else {
      await prisma.organizationMember.create({
        data: { organizationId: seeded.organizationId, role: 'owner', userId: seeded.userId },
      })
    }
    await prisma.project.create({
      data: {
        id: seeded.projectId,
        name: bound ? null : 'P',
        organizationId: seeded.organizationId,
      },
    })
    await prisma.team.create({
      data: {
        id: seeded.teamId,
        name: bound ? null : 'T',
        projectId: seeded.projectId,
        externalOrgId: bound ? identity.organizationId : null,
        externalTeamId: bound ? identity.teamId : null,
      },
    })
    if (bound) {
      await prisma.project.update({
        where: { id: seeded.projectId },
        data: { teamId: seeded.teamId },
      })
    }
    await prisma.voiceInstallation.create({ data: {
      id: seeded.installationId, organizationId: seeded.organizationId, platform: 'ios', userId: seeded.userId,
    } })
    await prisma.refreshToken.create({ data: {
      expiresAt: new Date(Date.now() + 86_400_000), familyId: randomUUID(),
      providerId: bound ? 'uoa' : 'local', providerType: bound ? 'uoa' : 'password',
      sessionId: seeded.sessionId,
      tokenHash: `hash-${seeded.sessionId}`, userId: seeded.userId,
    } })
    await run(prisma, seeded)
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId: seeded.userId } })
      await tx.voiceDeviceCredential.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.voiceInstallation.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.productAccountLink.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.organizationPrincipal.deleteMany({ where: { organizationId: seeded.organizationId } })
      await tx.organizationMember.deleteMany({ where: { organizationId: seeded.organizationId } })
      if (bound) {
        // An established UOA anchor cannot be detached while its team exists;
        // remove this fixture's owning tenant and let its product hierarchy
        // cascade in foreign-key order.
        await tx.organization.delete({ where: { id: seeded.organizationId } })
      } else {
        await tx.project.updateMany({ where: { id: seeded.projectId }, data: { teamId: null } })
        await tx.team.deleteMany({ where: { id: seeded.teamId } })
        await tx.project.deleteMany({ where: { id: seeded.projectId } })
        await tx.organization.delete({ where: { id: seeded.organizationId } })
      }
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
  const identity = { subject: `voice-subject-${seeded.userId}`, organizationId: `uoa-${seeded.organizationId}`,
    teamId: `voice-team-${seeded.teamId}`, tokenVersion: 4 }
  const [organization, principal, team] = await Promise.all([
    prisma.organization.findUnique({ where: { id: seeded.organizationId }, select: { externalOrgId: true } }),
    prisma.organizationPrincipal.findUnique({
      where: { organizationId_userId: { organizationId: seeded.organizationId, userId: seeded.userId } },
      select: { uoaSub: true },
    }),
    prisma.team.findUnique({ where: { id: seeded.teamId }, select: { externalOrgId: true, externalTeamId: true } }),
  ])
  if (organization?.externalOrgId !== identity.organizationId
    || principal?.uoaSub !== identity.subject
    || team?.externalOrgId !== identity.organizationId
    || team.externalTeamId !== identity.teamId) {
    throw new Error('the voice credential fixture must be created with its stable bound UOA identity')
  }
  await prisma.productAccountLink.create({ data: {
    organizationId: seeded.organizationId, userId: seeded.userId, productSlug: 'nessie',
    status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
  } })
  return identity
}
