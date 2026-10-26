import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createInMemoryStateStore, createPgSecretStore, createMcpSecretResolver,
  type SecretStore, type AppConnectContext } from '../src/index.js'

export const RESOURCE = 'https://93.184.216.34/mcp'
export const ISSUER = 'https://93.184.216.35'
export const CALLBACK = 'https://api.example.test/api/mcp/oauth/callback'
const ENCRYPTION = 'synthetic-own-client-fixture-key'

export const ownClientFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `Own client ${randomUUID()}` } })
  const users: string[] = []
  const refs: string[] = []
  t.after(async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.mcpOAuthSecret.deleteMany({ where: { ref: { in: refs } } })
    await prisma.$disconnect()
  })
  const owner = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  const other = await prisma.user.create({ data: { email: `${randomUUID()}@example.test` } })
  users.push(owner.id, other.id)
  await prisma.organizationMember.createMany({ data: [owner, other].map(user => ({
    organizationId: org.id, userId: user.id, role: 'member' })) })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Research' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Research' } })
  await prisma.teamMember.createMany({ data: [owner, other].map(user => ({ teamId: team.id, userId: user.id })) })
  const actorFor = async (userId: string): Promise<AuthorizedActionContext> => {
    const actor: AuthorizedActionContext = { actor: { actorId: userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, projectId: project.id, teamId: team.id },
      actionContext: { requestId: randomUUID(), teamId: team.id } }
    const prepared = await prepareActorHumanAuthority(createUoaHumanAdmission(prisma), actor)
    if (prepared.decision.status !== 'allowed' || !prepared.actorContext) throw new Error('Fixture admission failed')
    return prepared.actorContext
  }
  const catalog = await prisma.mcpCatalogEntry.create({ data: { organizationId: org.id,
    name: `own-client-${randomUUID()}`, label: 'Research CRM', description: 'Synthetic fixture',
    protocol: 'http', authMethod: 'oauth2', authConfig: { method: 'oauth2' },
    defaultTransportConfig: { transport: 'http', url: RESOURCE },
    status: 'published', visibility: 'private', ownerUserId: owner.id, createdBy: owner.id } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId: org.id,
    catalogEntryId: catalog.id, scopeType: 'user', scopeId: owner.id, installedBy: owner.id } })
  const metadata = { issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`,
    token_endpoint: `${ISSUER}/token`, token_endpoint_auth_methods_supported: ['client_secret_post'],
    code_challenge_methods_supported: ['S256'] } as Record<string, unknown>
  const requests: string[] = []
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input)
    requests.push(url)
    if (url === RESOURCE) return new Response('', { status: 401,
      headers: { 'www-authenticate': 'Bearer resource_metadata="https://93.184.216.34/resource-metadata"' } })
    if (url === 'https://93.184.216.34/resource-metadata') return Response.json({ resource: RESOURCE,
      authorization_servers: [ISSUER] })
    if (url === `${ISSUER}/.well-known/oauth-authorization-server`) return Response.json(metadata)
    return new Response('', { status: 404 })
  }) as typeof fetch
  const vault = createPgSecretStore(prisma, ENCRYPTION)
  const secretStore: SecretStore = {
    put: async value => { const ref = await vault.put(value); refs.push(ref); return ref },
    putInTransaction: async (tx, value) => {
      const ref = await vault.putInTransaction!(tx, value); refs.push(ref); return ref
    },
  }
  const stateStore = createInMemoryStateStore()
  const secretResolver = createMcpSecretResolver(prisma, ENCRYPTION)
  const context: AppConnectContext = { prisma, actorContext: await actorFor(owner.id), secretResolver,
    managerFactory: () => ({ open: async () => 'synthetic-connection', listTools: async () => [],
      close: async () => undefined, closeAll: async () => undefined }) as never,
    oauth: { callbackUrl: CALLBACK, stateStore, secretStore, discovery: { fetchImpl } } }
  return { prisma, org, owner, other, team, project, catalog, instance, context, metadata, requests,
    refs, stateStore, secretStore, secretResolver, actorFor, fetchImpl }
}
