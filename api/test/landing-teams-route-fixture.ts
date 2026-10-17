import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import Fastify, { type FastifyInstance } from 'fastify'

import { REFRESH_COOKIE_NAME } from '../src/lib/refresh-cookie.js'
import { createCorsOriginChecker } from '../src/lib/server-origin-policy.js'
import { LANDING_TEAMS_PATH, registerAuthLandingTeamsRoute } from '../src/routes/auth-landing-teams.js'
import { hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import type { LandingTeamsDeps } from '../src/services/landing-teams.js'

export const LANDING = 'https://nessie.works'
export const LANDING_WWW = 'https://www.nessie.works'
export const APP = 'https://app.nessie.works'

export const USER_A = '11111111-1111-4111-8111-111111111111'
export const USER_B = '22222222-2222-4222-8222-222222222222'
export const SESSION_A = '33333333-3333-4333-8333-333333333333'
const FAMILY_A = '44444444-4444-4444-8444-444444444444'
const TOKEN_ROW_A = '55555555-5555-4555-8555-555555555555'

type TokenRow = {
  id: string
  userId: string
  familyId: string
  sessionId: string
  providerId: string
  providerType: string
  tokenHash: string
  revokedAt: Date | null
  replacedById: string | null
  replayProtectedUntil: Date | null
  expiresAt: Date
}

export const tokenRow = (rawToken: string, overrides: Partial<TokenRow> = {}): TokenRow => ({
  id: TOKEN_ROW_A,
  userId: USER_A,
  familyId: FAMILY_A,
  sessionId: SESSION_A,
  providerId: 'local',
  providerType: 'local-bootstrap',
  tokenHash: hashRefreshToken(rawToken),
  revokedAt: null,
  replacedById: null,
  replayProtectedUntil: null,
  expiresAt: new Date(Date.now() + 60_000),
  ...overrides,
})

/** Two users and memberships make the team boundary a property of the reader. */
export const createFakePrisma = (input: {
  tokens: TokenRow[]
  revokedSessions?: string[]
  uoa?: boolean
}) => {
  const orgMembers = [
    { userId: USER_A, organizationId: '66666666-6666-4666-8666-666666666661', role: 'owner', organization: { id: '66666666-6666-4666-8666-666666666661', name: 'Acme' } },
    { userId: USER_B, organizationId: '66666666-6666-4666-8666-666666666662', role: 'owner', organization: { id: '66666666-6666-4666-8666-666666666662', name: 'Other Co' } },
  ]
  const projectMembers = [
    { userId: USER_A, projectId: '77777777-7777-4777-8777-777777777771', project: { id: '77777777-7777-4777-8777-777777777771', name: 'Acme', organizationId: '66666666-6666-4666-8666-666666666661' } },
    { userId: USER_B, projectId: '77777777-7777-4777-8777-777777777772', project: { id: '77777777-7777-4777-8777-777777777772', name: 'Other', organizationId: '66666666-6666-4666-8666-666666666662' } },
  ]
  const teamMembers = [
    { userId: USER_A, teamId: '88888888-8888-4888-8888-888888888881', createdAt: new Date(1), team: { id: '88888888-8888-4888-8888-888888888881', name: 'Design', project: { id: '77777777-7777-4777-8777-777777777771', teamId: null }, projects: [] } },
    { userId: USER_A, teamId: '88888888-8888-4888-8888-888888888882', createdAt: new Date(2), team: { id: '88888888-8888-4888-8888-888888888882', name: 'Sales', project: { id: '77777777-7777-4777-8777-777777777771', teamId: null }, projects: [] } },
    { userId: USER_B, teamId: '88888888-8888-4888-8888-888888888883', createdAt: new Date(0), team: { id: '88888888-8888-4888-8888-888888888883', name: 'Secret', project: { id: '77777777-7777-4777-8777-777777777772', teamId: null }, projects: [] } },
  ]
  type Where = { where: { userId: string } }
  const byCreation = <Row extends { createdAt?: Date }>(rows: Row[]): Row[] =>
    [...rows].sort((left, right) => (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0))
  return {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => ({
        tokenVersion: 0,
        organizationMembers: orgMembers.filter((row) => row.userId === where.id),
        projectMembers: projectMembers.filter((row) => row.userId === where.id),
        teamMembers: byCreation(teamMembers.filter((row) => row.userId === where.id)),
      }),
    },
    refreshToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        input.tokens.find((row) => row.tokenHash === where.tokenHash) ?? null,
    },
    authSession: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        input.revokedSessions?.includes(where.id) ? { revokedAt: new Date() } : null,
    },
    organizationMember: {
      findMany: async ({ where }: Where) => orgMembers.filter((row) => row.userId === where.userId),
    },
    projectMember: {
      findMany: async ({ where }: Where) => projectMembers.filter((row) => row.userId === where.userId),
    },
    teamMember: {
      findMany: async ({ where }: Where) => teamMembers.filter((row) => row.userId === where.userId),
      findFirst: async ({ where }: Where) =>
        [...teamMembers]
          .filter((row) => row.userId === where.userId)
          .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())[0] ?? null,
    },
    uoaSessionCredential: {
      findUnique: async ({ where }: { where: { familyId: string } }) => input.uoa && where.familyId === FAMILY_A
        ? {
            familyId: FAMILY_A,
            userId: USER_A,
            providerId: 'uoa',
            subject: 'uoa-subject-a',
            organizationId: 'uoa-org-acme',
            teamId: 'uoa-team-design',
            tokenVersion: 3,
            configUrl: 'https://authentication.unlikeotherai.com/config',
            refreshTokenHash: 'h',
            refreshTokenCiphertext: 'c',
            refreshTokenIv: 'i',
            refreshTokenAuthTag: 't',
            refreshTokenExpiresAt: new Date(Date.now() + 60_000),
            lastLocalTokenId: TOKEN_ROW_A,
            generation: 1,
          }
        : null,
    },
    team: {
      findFirst: async () => ({
        id: '88888888-8888-4888-8888-888888888881',
        projectId: '77777777-7777-4777-8777-777777777771',
        project: { id: '77777777-7777-4777-8777-777777777771', organizationId: '66666666-6666-4666-8666-666666666661', organization: { members: [{ role: 'owner' }] } },
      }),
      findMany: async () => [],
    },
    productAccountLink: {
      findUnique: async () => ({ id: 'link-a', status: 'linked', uoaSub: 'uoa-subject-a', uoaTokenVersion: 3 }),
    },
  }
}

export const buildApp = async (
  prisma: ReturnType<typeof createFakePrisma>,
  options: {
    landingOrigins?: string[]
    readTeamPeople?: LandingTeamsDeps['readTeamPeople']
    teamHostBaseDomain?: string
  } = {},
): Promise<FastifyInstance> => {
  const app = Fastify()
  await app.register(cors, {
    credentials: true,
    origin: createCorsOriginChecker({
      allowedOrigins: new Set([APP]),
      mode: 'selfHosted',
      teamHostBaseDomain: options.teamHostBaseDomain,
    }),
  })
  await app.register(cookie)
  registerAuthLandingTeamsRoute(app, {
    prisma: prisma as never,
    landingOrigins: new Set(options.landingOrigins ?? [LANDING, LANDING_WWW]),
    teamHostBaseDomain: options.teamHostBaseDomain,
    adminOrigin: APP,
    resolveTeamAddress: async (teamId) =>
      teamId === 'uoa-team-design' ? { teamSlug: 'design', orgSlug: 'acme' } : null,
    ...(options.readTeamPeople ? { readTeamPeople: options.readTeamPeople } : {}),
    uoaDirectoryRefreshDeps: { settings: null },
  })
  return app
}

export const getLandingTeams = (app: FastifyInstance, headers: Record<string, string>) =>
  app.inject({ method: 'GET', url: LANDING_TEAMS_PATH, headers })

export const liveUoaActor: NonNullable<LandingTeamsDeps['readTeamPeople']> =
  async (_prisma, input) => input.userId === USER_A
    ? [{ userId: USER_A, displayName: null, email: null, avatarImageUrl: null, orgRole: 'owner', teamRole: 'member' }]
    : []

export { REFRESH_COOKIE_NAME }
