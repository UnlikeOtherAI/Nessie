import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify, { type FastifyReply } from 'fastify'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import type { ModelClient } from '@nessie/runtime'
import { isAdminActor, type AuthorizedActionContext, type TableLimits, type WsScope } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import {
  createTeamDataConnections, dropTeamDatabase, resolveTeamDataSettings, type TeamDataConnections,
} from '@nessie/team-data'

import { sendApiError } from '../src/lib/api.js'
import { registerTablesRoutes } from '../src/routes/tables/index.js'
import type { RouteDeps } from '../src/routes/types.js'

// `/api/v1/tables` against a real Postgres: an organisation of its own with two
// teams, a protected and a public project in the first, people in each role,
// and the team databases it made dropped afterwards. Exports nothing global.

export const ORIGIN = 'https://tables.example.test'
export const databaseTest = Boolean(process.env.DATABASE_URL)
const RING = 'tables-routes-test-ring-not-a-secret-0123456789'

export type Published = { scopes: WsScope[]; event: string; data: unknown }
type ChatJson = ModelClient['chatJson']

export const actorFor = (
  organizationId: string, userId: string, teamId: string, roles: string[] = ['member'],
): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles },
  tenant: { organizationId, teamId },
  actionContext: { requestId: randomUUID() },
}) as AuthorizedActionContext

export const tablesWorld = async (t: TestContext, options: {
  limits?: Partial<TableLimits>; chatJson?: ChatJson; enabled?: boolean
} = {}) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `Tables routes ${suffix}` } })
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const teamA = await prisma.team.create({ data: { name: 'Venues', projectId: anchor.id } })
  const teamB = await prisma.team.create({ data: { name: 'Elsewhere', projectId: anchor.id } })
  const user = (name: string) => prisma.user.create({ data: { email: `tables-${name}-${suffix}@example.test`,
    displayName: name } })
  const [member, projectMember, admin, outsider] = await Promise.all([user('Member'), user('Insider'),
    user('Admin'), user('Outsider')])
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: member.id, role: 'member' as const },
    { organizationId: organization.id, userId: projectMember.id, role: 'member' as const },
    { organizationId: organization.id, userId: admin.id, role: 'admin' as const },
    { organizationId: organization.id, userId: outsider.id, role: 'member' as const },
  ] })
  await prisma.teamMember.createMany({ data: [
    ...[member, projectMember, admin].map((row) => ({ teamId: teamA.id, userId: row.id })),
    { teamId: teamB.id, userId: outsider.id },
  ] })
  const protectedProject = await prisma.project.create({ data: { organizationId: organization.id,
    name: 'Bids', teamId: teamA.id, visibility: 'protected' } })
  const publicProject = await prisma.project.create({ data: { organizationId: organization.id,
    name: 'Open', teamId: teamA.id, visibility: 'public' } })
  await prisma.projectMember.create({ data: { projectId: protectedProject.id, userId: projectMember.id } })

  const config = { database: { url: process.env.DATABASE_URL!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG }
  const resolved = resolveTeamDataSettings(config)
  const teamData: TeamDataConnections = createTeamDataConnections({ config, prisma, encryptionKeyRing: RING,
    settings: { ...resolved, enabled: options.enabled ?? true, limits: { ...resolved.limits, ...options.limits } } })

  let current = actorFor(organization.id, member.id, teamA.id)
  const published: Published[] = []
  const app = Fastify()
  const deps = {
    prisma,
    teamData,
    personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: () => current,
    requireUserActor: () => true,
    requireOrgAdmin: (actor: AuthorizedActionContext, reply: FastifyReply) => {
      if (isAdminActor(actor)) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    parseHeaderValue: (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value),
    isJsonContentType: (request: { headers: Record<string, unknown> }) =>
      /^application\/json/i.test(String(request.headers['content-type'] ?? '')),
    allowedCorsOrigins: new Set([ORIGIN]),
    config: { mode: 'local' },
    realtimeHub: { publishWs: async (scopes: WsScope[], input: { event: string; data: unknown }) => {
      published.push({ scopes, ...input })
    } },
    sharedModelClient: options.chatJson ? { chatJson: options.chatJson } : null,
  } as unknown as RouteDeps
  registerTablesRoutes(app, deps)

  t.after(async () => {
    await app.close()
    await teamData.close()
    await dropTeamDatabase(teamData, teamA.id)
    await dropTeamDatabase(teamData, teamB.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    const people = [member, projectMember, admin, outsider].map((row) => row.id)
    await prisma.user.deleteMany({ where: { id: { in: people } } })
    await prisma.$disconnect()
  })

  const as = (who: { id: string }, teamId = teamA.id, roles: string[] = ['member']) => {
    current = actorFor(organization.id, who.id, teamId, roles)
  }
  const get = (url: string) => app.inject({ method: 'GET', url })
  const send = (method: 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url,
    headers: { origin: ORIGIN }, ...(payload !== undefined ? { payload } : {}) })
  const data = <T = Record<string, unknown>>(response: { json: () => unknown }): T =>
    (response.json() as { data: T }).data
  const errorCode = (response: { json: () => unknown }): string | undefined =>
    (response.json() as { error?: { code?: string } }).error?.code

  return { app, prisma, organization, teamA, teamB, member, projectMember, admin, outsider, protectedProject,
    publicProject, teamData, published, as, get, send, data, errorCode }
}

export type TablesWorld = Awaited<ReturnType<typeof tablesWorld>>
