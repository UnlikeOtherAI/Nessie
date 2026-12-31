import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'
import { registerMcpAgentAuthRoutes } from '../src/routes/mcp-agent-auth.js'
import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import { registerMcpAgentOAuthRoutes } from '../src/routes/mcp-agent-oauth.js'
import { registerMcpTeamAccessRoutes } from '../src/routes/mcp-agent-team-access.js'

export const ISSUER = 'https://api.example.test'
const ADMIN = 'https://app.example.test'
export const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

type Seed = {
  organizationId: string
  teams: { projectId: string; teamId: string }[]
  userId: string
}

export const seed = async (prisma: PrismaClient, teamCount: number): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `multi ${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Approver', email: `multi-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId: org.id, role: 'member', userId: user.id } })
  const teams = []
  for (let index = 0; index < teamCount; index += 1) {
    const project = await prisma.project.create({ data: { name: `p${index}`, organizationId: org.id } })
    const team = await prisma.team.create({ data: { name: `Team ${index}`, projectId: project.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    teams.push({ projectId: project.id, teamId: team.id })
  }
  return { organizationId: org.id, teams, userId: user.id }
}

export const actorIn = (s: Seed, index: number, userId = s.userId) => AuthorizedActionContextSchema.parse({
  actionContext: { requestId: 'multi-team-test' },
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId: s.organizationId, ...s.teams[index]! },
})

export const cleanup = async (prisma: PrismaClient, s: Seed, clientIds: string[]) => {
  await prisma.agentAccessCredential.deleteMany({ where: { userId: s.userId } })
  await prisma.agentAuthorizationRequest.deleteMany({ where: { oauthClientId: { in: clientIds } } })
  await prisma.agentOAuthClient.deleteMany({ where: { id: { in: clientIds } } })
  await prisma.organization.delete({ where: { id: s.organizationId } }).catch(() => undefined)
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
}

/** The consent routes, as whoever `session.actor` currently is. */
export const buildApp = async (prisma: PrismaClient, session: { actor: AuthorizedActionContext }) => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN
  const app = Fastify()
  const deps = {
    config: { api: { mcpAliasOrigins: ['https://alias.example.test'], publicUrl: ISSUER }, mode: 'selfHosted' },
    prisma,
    requireActorContext: () => session.actor,
    requireOrgAdmin: (actor: AuthorizedActionContext) => actor.actor.roles?.includes('owner') === true,
    personDisplays: { resolve: async () => [] },
  } as never
  registerMcpAgentAuthRoutes(app, deps)
  registerMcpAgentOAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  registerMcpTeamAccessRoutes(app, deps)
  await app.ready()
  return app
}

export const form = (fields: Record<string, string>) => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  payload: new URLSearchParams(fields).toString(),
})

/** Register a client and send its sign-in to the consent screen. */
export const startSignIn = async (app: FastifyInstance, resource?: string) => {
  const registered = (await app.inject({
    method: 'POST',
    payload: { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' },
    url: '/mcp/oauth/register',
  })).json()
  const verifier = randomBytes(32).toString('base64url')
  const authorize = await app.inject({
    method: 'GET',
    url: `/mcp/oauth/authorize?${new URLSearchParams({
      client_id: registered.client_id,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      redirect_uri: REDIRECT,
      response_type: 'code',
      ...(resource ? { resource } : {}),
      scope: 'boards_read',
      state: 's',
    })}`,
  })
  const requestId = new URL(authorize.headers.location as string).searchParams.get('authorize')!
  return { clientId: registered.client_id as string, requestId, verifier }
}

export const post = async (app: FastifyInstance, url: string, payload: Record<string, unknown>) => {
  const response = await app.inject({ method: 'POST', payload, url: `/api/v1/integrations/mcp/agent-access/authorization${url}` })
  return { body: response.json(), status: response.statusCode }
}
