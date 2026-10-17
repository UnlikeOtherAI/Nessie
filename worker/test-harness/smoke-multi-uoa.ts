import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { PrismaClient } from '@prisma/client'

const FIXTURE_DIRECTORY = dirname(fileURLToPath(import.meta.url))
const UOA_BASE_URL = 'https://1.1.1.1'
const UOA_DOMAIN = 'nessie.multi-instance.test'
const UOA_ORGANIZATION_ID = 'uoa-multi-instance-organization'
const UOA_SUBJECT = 'uoa-multi-instance-owner'
const UOA_TEAM_ID = 'uoa-multi-instance-team'
const UOA_TOKEN_VERSION = 1

type SeededBoundOwner = {
  organizationId: string
  projectId: string
  teamId: string
  token: string
  userId: string
}

/**
 * A bounded UOA `/org/me` contract fixture for the self-hosted smoke.
 * Its preload validates every product-signed assertion before answering.
 */
export const createSmokeUoaFixture = (config: {
  authSecret: string
  encryptionKeyRing: string
  repoRoot: string
}) => {
  const signingKeyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const privateKeyPem = String(signingKeyPair.privateKey.export({ format: 'pem', type: 'pkcs8' }))
  const identity = {
    organizationId: UOA_ORGANIZATION_ID,
    subject: UOA_SUBJECT,
    teamId: UOA_TEAM_ID,
    tokenVersion: UOA_TOKEN_VERSION,
  }
  const environment = {
    DEEPSIGNAL_MCP_APP_KEY: `dsk_${randomUUID().replaceAll('-', '')}`,
    NODE_OPTIONS: [
      process.env.NODE_OPTIONS,
      `--import=${pathToFileURL(resolve(FIXTURE_DIRECTORY, 'uoa-org-me-fixture.mjs')).href}`,
    ].filter((value): value is string => Boolean(value)).join(' '),
    SMOKE_UOA_BASE_URL: UOA_BASE_URL,
    SMOKE_UOA_DOMAIN: UOA_DOMAIN,
    SMOKE_UOA_ORGANIZATION_ID: UOA_ORGANIZATION_ID,
    SMOKE_UOA_PUBLIC_KEY_B64: Buffer.from(String(
      signingKeyPair.publicKey.export({ format: 'pem', type: 'spki' }),
    )).toString('base64'),
    SMOKE_UOA_SUBJECT: UOA_SUBJECT,
    SMOKE_UOA_TEAM_ID: UOA_TEAM_ID,
    SMOKE_UOA_TOKEN_VERSION: String(UOA_TOKEN_VERSION),
    UOA_BASE_URL,
    UOA_CLIENT_SECRET: randomUUID(),
    UOA_CONFIG_JWT_KID: 'multi-instance-smoke',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
    UOA_CONFIG_URL: `https://${UOA_DOMAIN}/uoa/config`,
    UOA_DOMAIN,
    UOA_JWKS_URL: `https://${UOA_DOMAIN}/.well-known/jwks.json`,
    UOA_REDIRECT_URL: `https://${UOA_DOMAIN}/auth/callback`,
  }

  const seedBoundOwner = async (prisma: PrismaClient): Promise<SeededBoundOwner> => {
    const userId = randomUUID()
    const organization = await prisma.organization.create({ data: {
      externalOrgId: UOA_ORGANIZATION_ID,
      name: null,
    } })
    const project = await prisma.project.create({ data: {
      name: null,
      organizationId: organization.id,
    } })
    const team = await prisma.team.create({ data: {
      externalOrgId: UOA_ORGANIZATION_ID,
      externalTeamId: UOA_TEAM_ID,
      name: null,
      projectId: project.id,
    } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const user = await prisma.user.create({ data: {
      id: userId,
      uoaSub: UOA_SUBJECT,
      email: null,
      displayName: null,
      avatarUrl: null,
      passwordHash: null,
    } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId: organization.id,
      userId: user.id,
      uoaSub: UOA_SUBJECT,
    } })
    await prisma.productAccountLink.create({ data: {
      activeOrgId: UOA_ORGANIZATION_ID,
      activeTeamId: UOA_TEAM_ID,
      externalAccountId: UOA_SUBJECT,
      organizationId: organization.id,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: UOA_SUBJECT,
      uoaTokenVersion: UOA_TOKEN_VERSION,
      userId: user.id,
    } })
    await prisma.channel.create({ data: {
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      label: 'General',
      slug: 'general',
      visibility: 'public',
    } })
    const { issueSessionToken } = await import(pathToFileURL(
      resolve(config.repoRoot, 'api', 'dist', 'auth', 'session.js'),
    ).href)
    const session = await issueSessionToken({
      org: organization.id,
      proj: project.id,
      providerId: 'uoa',
      providerType: 'uoa',
      roles: ['owner'],
      sub: user.id,
      team: team.id,
      tv: user.tokenVersion,
      uoaIdentity: identity,
    }, config.authSecret, 60 * 60)
    await prisma.authSession.create({ data: {
      id: session.sessionId,
      userId: user.id,
      userAgent: 'Nessie multi-instance UOA smoke',
    } })
    const { issueRefreshToken } = await import(pathToFileURL(
      resolve(config.repoRoot, 'api', 'dist', 'services', 'refresh-token.js'),
    ).href)
    await issueRefreshToken(prisma, {
      encryption: config.encryptionKeyRing,
      organizationId: organization.id,
      providerId: 'uoa',
      providerType: 'uoa',
      sessionId: session.sessionId,
      ttlSeconds: 60 * 60,
      uoaSession: {
        configUrl: `https://${UOA_DOMAIN}/uoa/config`,
        identity,
        refreshToken: `smoke-${randomUUID()}`,
        refreshTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
      userId: user.id,
    })
    return {
      organizationId: organization.id,
      projectId: project.id,
      teamId: team.id,
      token: session.token,
      userId: user.id,
    }
  }

  return { environment, identity, seedBoundOwner }
}
