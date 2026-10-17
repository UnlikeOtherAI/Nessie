import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'

import { issueRefreshToken } from '../src/services/refresh-token.js'

export const AUTH_SECRET = 'postgres-refresh-race-secret'
export const DAY_MS = 24 * 60 * 60 * 1_000

export const createBoundPrincipal = async (prisma: PrismaClient) => {
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const subject = `uoa-sub-${randomUUID()}`
  const organization = await prisma.organization.create({
    data: { externalOrgId, name: null },
  })
  const anchor = await prisma.project.create({
    data: { name: null, organizationId: organization.id },
  })
  await prisma.team.create({
    data: {
      externalOrgId,
      externalTeamId,
      name: null,
      projectId: anchor.id,
    },
  })
  const user = await prisma.user.create({ data: { uoaSub: subject } })
  await prisma.organizationPrincipal.create({
    data: { organizationId: organization.id, userId: user.id, uoaSub: subject },
  })
  await prisma.productAccountLink.create({
    data: {
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      externalAccountId: subject,
      lastVerifiedAt: new Date(),
      organizationId: organization.id,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: subject,
      uoaTokenVersion: 7,
      userId: user.id,
    },
  })
  return { externalOrgId, externalTeamId, organizationId: organization.id, subject, userId: user.id }
}

export const issueUoaFamily = async (
  prisma: PrismaClient,
  principal: Awaited<ReturnType<typeof createBoundPrincipal>>,
  refreshToken = `uoa-${randomUUID()}`,
  refreshTokenExpiresAt = new Date(Date.now() + 30 * DAY_MS),
) => issueRefreshToken(prisma, {
  encryption: AUTH_SECRET,
  organizationId: principal.organizationId,
  providerId: 'uoa',
  providerType: 'uoa',
  sessionId: randomUUID(),
  ttlSeconds: 3_600,
  userId: principal.userId,
  uoaSession: {
    configUrl: 'https://api.example.com/api/auth/sso/config',
    identity: {
      organizationId: principal.externalOrgId,
      subject: principal.subject,
      teamId: principal.externalTeamId,
      tokenVersion: 7,
    },
    refreshToken,
    refreshTokenExpiresAt,
  },
})
