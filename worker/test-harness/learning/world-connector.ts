// The fixture world as an MCP connector. The catalogue entry, the team
// instance, one registry row per world tool and the agent's explicit grants
// are ordinary rows written through the ordinary grant writer, so the run's
// real toolset, `tool_catalog`, freshness check, auto-review and effect ledger
// all apply. Only the last step — the transport call — is answered in-process
// through `ExecutionDependencies.mcpDispatch`, keyed by the sentinel URL's
// organisation, so no socket is ever opened.
import { randomUUID } from 'node:crypto'
import { setAgentToolPolicyForRegistryEntry } from '@nessie/mcp-manage'
import type { Prisma, PrismaClient } from '@prisma/client'

import type { dispatchTool } from '../../src/run/tool-dispatch.js'
import type { World } from './engine/index.js'
import type { LearningFixture } from './fixtures/index.js'
import type { SeedScope } from '../pipeline.js'

/** A reserved name (RFC 2606): it can never resolve, so a missed seam fails rather than dials out. */
export const WORLD_HOST = 'learning-world.invalid'

/** Plain data, so a prepared organisation can be handed from one harness process to the next. */
export type WorldConnector = { instanceId: string; registryEntryIds: Record<string, string> }

/** The active world per organisation. One per harness, never module state. */
export type WorldRegistry = {
  activate: (organizationId: string, world: World) => void
  active: (organizationId: string) => World | null
  release: (organizationId: string) => void
}

export const createWorldRegistry = (): WorldRegistry => {
  const worlds = new Map<string, World>()
  return {
    activate: (organizationId, world) => { worlds.set(organizationId, world) },
    active: (organizationId) => worlds.get(organizationId) ?? null,
    release: (organizationId) => { worlds.delete(organizationId) },
  }
}

/** The transport seam: a world tool call becomes `world.call`, answered with the world's JSON. */
export const createWorldDispatch = (registry: WorldRegistry): typeof dispatchTool => async (input) => {
  const connection = input.spec.transport === 'mcp' ? input.spec.connection : null
  if (!connection || connection.transport !== 'http' || input.spec.transport !== 'mcp') {
    throw new Error('The learning world answers only its own MCP connector.')
  }
  const url = new URL(connection.url)
  if (url.hostname !== WORLD_HOST) throw new Error(`Refusing a non-world MCP endpoint: ${url.hostname}`)
  const organizationId = url.pathname.split('/').filter(Boolean)[0] ?? ''
  const world = registry.active(organizationId)
  if (!world) throw new Error(`No world is active for organisation ${organizationId}`)
  const response = world.call(input.spec.toolName, input.args)
  return { success: response['ok'] !== false, output: JSON.stringify(response), raw: response }
}

/**
 * Install the fixture's world in the seeded organisation: a private catalogue
 * entry, a team-scoped instance whose tools need an explicit grant, and that
 * grant for the evaluated agent through the real writer.
 */
export const installWorldConnector = async (
  prisma: PrismaClient,
  scope: SeedScope,
  fixture: LearningFixture,
): Promise<WorldConnector> => {
  if (!fixture.world) throw new Error(`${fixture.id} has no world connector`)
  const catalog = await prisma.mcpCatalogEntry.create({ data: {
    organizationId: scope.organizationId,
    name: `learning-world-${fixture.id.toLowerCase()}-${randomUUID().slice(0, 8)}`,
    label: fixture.world.connectorLabel,
    description: `${fixture.world.connectorLabel} (learning evaluation world)`,
    protocol: 'http',
    authMethod: 'none',
    authConfig: { method: 'none' },
    defaultTransportConfig: { transport: 'http', url: `http://${WORLD_HOST}/${scope.organizationId}` },
    status: 'published',
    visibility: 'private',
    createdBy: scope.userId,
  } })
  const instance = await prisma.mcpServerInstance.create({ data: {
    organizationId: scope.organizationId, catalogEntryId: catalog.id, installedBy: scope.userId,
    scopeType: 'team', scopeId: scope.teamId, lifecycleState: 'active', requiresExplicitToolGrant: true,
  } })
  const registryEntryIds: Record<string, string> = {}
  for (const tool of fixture.world.tools) {
    const entry = await prisma.toolRegistryEntry.create({ data: {
      organizationId: scope.organizationId, scopeKey: instance.id, toolId: `mcp:${instance.id}:${tool.name}`,
      label: tool.name, description: tool.description, overview: tool.description, handlerKind: 'mcp',
      mcpInstanceId: instance.id, metadata: { requiresExplicitGrant: true },
      inputSchema: tool.inputSchema as Prisma.InputJsonValue, transportConfig: { toolName: tool.name },
    } })
    await setAgentToolPolicyForRegistryEntry(prisma, {
      agentId: scope.agentId, organizationId: scope.organizationId, actorUserId: scope.userId,
      actorTeamId: scope.teamId, toolRegistryEntryId: entry.id, enabled: true,
    })
    registryEntryIds[tool.name] = entry.id
  }
  return { instanceId: instance.id, registryEntryIds }
}

/** Take learning-only tools out of the connector before held-out runs: their rows stop being offered. */
export const withholdWorldTools = async (
  prisma: PrismaClient,
  connector: WorldConnector,
  toolNames: readonly string[],
): Promise<void> => {
  const ids = toolNames.map((name) => connector.registryEntryIds[name]).filter((id): id is string => Boolean(id))
  if (ids.length === 0) return
  await prisma.toolRegistryEntry.updateMany({ where: { id: { in: ids } }, data: { enabled: false } })
}
