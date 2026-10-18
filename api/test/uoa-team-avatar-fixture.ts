import { generateKeyPairSync } from 'node:crypto'
import Fastify from 'fastify'
import multipart from '@fastify/multipart'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerTeamAvatarRoutes } from '../src/routes/team-avatar.js'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const otherOrganizationId = '00000000-0000-4000-8000-000000000099'
export const projectId = '00000000-0000-4000-8000-000000000002'
export const teamId = '00000000-0000-4000-8000-000000000003'
export const localTeamId = '00000000-0000-4000-8000-000000000004'
export const userId = '00000000-0000-4000-8000-00000000000a'
export const externalTeamId = 'uoa-team-42'
export const externalOrgId = 'uoa-org-7'
export const otherTeamId = '00000000-0000-4000-8000-000000000005'
export const otherExternalTeamId = 'uoa-team-99'

export const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// A public IP literal, not a hostname: the relay goes through safeFetch, which
// resolves the host before dialling, and a literal is validated without DNS —
// so these route tests (which stub globalThis.fetch) reach the stub instead of
// failing a lookup for a name that does not exist.
export const UOA_TEST_BASE_URL = 'https://93.184.216.34'

// A real key: the `/org/*` relay signs a subject assertion with it, so a
// placeholder would fail before any request was made.
const uoaPrivateKeyPem = String(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
)

// The UOA session the signed-in person holds, for the team they are in.
let authority: Awaited<ReturnType<typeof createUoaAssuranceFixture>> | undefined
const uoaIdentity = {
  organizationId: externalOrgId,
  subject: 'usr_ondra',
  teamId: externalTeamId,
  tokenVersion: 3,
  assuranceCredentialId: undefined as string | undefined,
}

export const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, {
    UOA_BASE_URL: UOA_TEST_BASE_URL,
    UOA_CLIENT_SECRET: 'test-client-secret',
    UOA_CONFIG_JWT_KID: 'test-kid',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(uoaPrivateKeyPem).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
    UOA_DOMAIN: 'nessie.test',
    UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
  })
  try {
    authority = await createUoaAssuranceFixture(uoaIdentity, { authBaseUrl: UOA_TEST_BASE_URL,
      sourceDomain: 'nessie.test', clientSecret: 'test-client-secret', kid: 'test-kid',
      configUrl: 'https://nessie.test/uoa/config.jwt', privateKeyPem: uoaPrivateKeyPem })
    uoaIdentity.assuranceCredentialId = authority.identity.assuranceCredentialId
    await run()
  } finally {
    await authority?.close()
    authority = undefined
    uoaIdentity.assuranceCredentialId = undefined
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

type TeamRow = {
  id: string
  organizationId: string
  externalOrgId: string | null
  externalTeamId: string | null
  name: string
}

const teams: TeamRow[] = [
  {
    id: teamId,
    organizationId,
    externalOrgId,
    externalTeamId: externalTeamId,
    name: 'Design',
  },
  // Another team in the same organisation, which the picker may read but
  // the session is not standing in.
  {
    id: otherTeamId,
    organizationId,
    externalOrgId,
    externalTeamId: otherExternalTeamId,
    name: 'Support',
  },
  // Bound to no UOA team — a purely local team.
  {
    id: localTeamId,
    organizationId,
    externalOrgId: null,
    externalTeamId: null,
    name: 'Local only',
  },
]

export const makePrisma = (): PrismaClient =>
  ({
    team: {
      // Two shapes reach this: the current-team routes scope by the
      // actor's organisation, the picker route by the signed-in user's
      // membership. Honour both `where`s — a fake that ignored one would widen
      // the result set past what production returns.
      findFirst: async ({
        where,
      }: {
        where: {
          id: string
          project?: { organizationId: string }
          members?: { some: { userId: string } }
        }
      }) => {
        const team = teams.find(
          (candidate) =>
            candidate.id === where.id &&
            (where.project
              ? candidate.organizationId === where.project.organizationId
              : true) &&
            (where.members ? where.members.some.userId === userId : true),
        )
        return team
          ? {
            externalOrgId: team.externalOrgId,
            externalTeamId: team.externalTeamId,
            name: team.name,
          }
          : null
      },
    },
  }) as unknown as PrismaClient

export const actorContextFor = (
  roles: string[],
  overrides: { teamId?: string; uoa?: boolean } = {},
): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles },
  tenant: {
    organizationId,
    projectId,
    teamId: overrides.teamId ?? teamId,
  },
  actionContext: {
    requestId: 'req-team-avatar',
    // Every bound positive carries the named original; explicit absence tests refusal.
    ...(overrides.uoa === false ? {} : { uoaIdentity }),
  },
} as unknown as AuthorizedActionContext)

export const makeApp = async (actorContext: AuthorizedActionContext) => {
  const app = Fastify({ logger: false })
  await app.register(multipart)
  registerTeamAvatarRoutes(app, {
    prisma: makePrisma(), uoaAssuranceResolver: authority?.resolver,
    requireActorContext: () => actorContext,
  } as unknown as Parameters<typeof registerTeamAvatarRoutes>[1])
  return app
}

// Build a multipart body without pulling in a form-data dependency.
export const multipartBody = (
  fieldname: string,
  filename: string,
  contentType: string,
  bytes: Buffer,
): { payload: Buffer; headers: Record<string, string> } => {
  const boundary = '----nessietest'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldname}"; ` +
      `filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
  return {
    payload: Buffer.concat([head, bytes, tail]),
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
  }
}

export type StubCall = {
  url: string
  method: string
  authorization?: string
  subjectAssertion?: string
}

export const stubFetch = (
  calls: StubCall[],
  respond: (call: StubCall) => Response,
): typeof fetch =>
  (async (input: URL | RequestInfo, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const call: StubCall = {
      url: String(input),
      method: init?.method ?? 'GET',
      authorization: headers.get('authorization') ?? undefined,
      subjectAssertion: headers.get('x-uoa-subject-assertion') ?? undefined,
    }
    calls.push(call)
    return respond(call)
  }) as unknown as typeof fetch

