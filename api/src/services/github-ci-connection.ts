import type { PrismaClient } from '@prisma/client'
import { McpError } from '@nessie/mcp-client'
import type { AuthorizedActionContext, GitHubCiConnection } from '@nessie/schemas'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { getStoreApp, storeCatalogWhere, resolveInstanceMcpTransport, withInstanceMcpConnection,
  type ManagerFactory, type SecretResolver } from '@nessie/mcp-manage'
import type { GitHubCiToolCall } from './github-ci-tools.js'

type Context = {
  prisma: PrismaClient
  actor: AuthorizedActionContext
  secretResolver: SecretResolver
  managerFactory?: ManagerFactory
}
const requiredTools = ['search_repositories', 'search_pull_requests']

/** Use the same live app visibility and per-person OAuth resolution as Apps. */
export const withGitHubCiConnection = async <T>(ctx: Context, read?: (call: GitHubCiToolCall) => Promise<T>) => {
  const candidates = await ctx.prisma.mcpCatalogEntry.findMany({
    where: { AND: [storeCatalogWhere(ctx.actor), { OR: [
      { name: 'github' }, { registryName: 'io.github.github/github-mcp-server' },
      { name: 'nessie-github', organizationId: null, nessieAppKind: 'connector', nessieAppRetiredAt: null },
    ] }] }, select: { id: true }, orderBy: { id: 'asc' },
  })
  const apps = await Promise.all(candidates.map(entry => getStoreApp(ctx.prisma, ctx.actor, entry.id)))
  const app = apps.find(entry => entry?.connections.some(item => item.status === 'connected'))
    ?? apps.find(entry => entry?.connections.length)
    ?? apps.find(entry => entry?.nessieApp === 'connector' && entry.availableForNewConnections)
    ?? apps.find(entry => entry !== null)
  const connection: GitHubCiConnection = {
    preferenceScope: [ctx.actor.tenant.organizationId, ctx.actor.tenant.teamId, ctx.actor.actor.actorId].join(':'),
    appPath: app ? '/admin/apps/' + encodeURIComponent(app.slug ?? app.id)
      + (app.connections.length ? '?tab=accounts' : '?connect=true') : '/admin/apps?tier=all&filter=all',
    status: app?.connections.length ? 'reconnect' : 'disconnected', incomplete: false,
  }
  const active = app?.connections.filter(item => item.status === 'connected') ?? []
  // Each OAuth account remains personal. Never use another person's grant or
  // silently retry another account after a provider has refused a read.
  for (const instance of active) {
    const credentialContext = {
      userId: ctx.actor.actor.actorId, organizationId: ctx.actor.tenant.organizationId,
      teamId: ctx.actor.tenant.teamId,
      expectedInstanceScope: { scopeType: instance.scopeType, scopeId: instance.scopeId },
    }
    const resolved = await resolveInstanceMcpTransport(ctx.prisma, instance.id, credentialContext, ctx.secretResolver)
    if (!resolved || resolved.lifecycleState !== 'active') continue
    try {
      const assertCurrent = async () => {
        const authority = await consumeActorHumanAuthority(ctx.prisma, ctx.actor)
        if (authority.status !== 'allowed') throw new Error('GITHUB_CI_ACCESS_UNAVAILABLE')
        const currentApp = await getStoreApp(ctx.prisma, ctx.actor, app!.id)
        const current = currentApp?.connections.find(item => item.id === instance.id
          && item.scopeType === instance.scopeType && item.scopeId === instance.scopeId
          && item.status === 'connected')
        if (!current) throw new Error('GITHUB_CI_CONNECTION_REMOVED')
        const authorized = await resolveInstanceMcpTransport(
          ctx.prisma, instance.id, credentialContext, ctx.secretResolver)
        if (!authorized || authorized.lifecycleState !== 'active'
          || JSON.stringify(authorized.transport) !== JSON.stringify(resolved.transport)) {
          throw new Error('GITHUB_CI_CREDENTIAL_CHANGED')
        }
      }
      await assertCurrent()
      return await withInstanceMcpConnection({ transport: resolved.transport, managerFactory: ctx.managerFactory },
        async (manager, id) => {
          const tools = await manager.listTools(id)
          if (!requiredTools.every(name => tools.some(tool => tool.name === name))) {
            await assertCurrent()
            return { connection: { ...connection, status: 'unsupported' as const }, result: undefined }
          }
          connection.status = 'ready'
          const call: GitHubCiToolCall = async (name, args) => {
            await assertCurrent()
            const result = await manager.callTool(id, name, args, { timeoutMs: 15_000 })
            await assertCurrent()
            return result
          }
          const result = read ? await read(call) : undefined
          await assertCurrent()
          return { connection, result }
        })
    } catch (error) {
      if (error instanceof McpError && error.kind === 'AUTH') return {
        connection: { ...connection, status: 'reconnect' as const }, result: undefined,
      }
      throw error
    }
  }
  return { connection, result: undefined }
}
