import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { AgentAccessScope } from '@prisma/client'
import { createT3CodingSessionToolGateway, type T3CatalogToolServices,
  type T3CodingSessionToolGatewayServices } from '@nessie/executor-manage'

import type { AgentConnectionTeam } from '../src/services/mcp-agent/agent-teams.js'
import type { McpConnection } from '../src/mcp/connection-teams.js'
import { buildNessieMcpServer } from '../src/mcp/server.js'
import type { SkillEvalArm } from '../src/mcp/skill-eval.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { nessieMcpToolSections } from '../src/mcp/tool-sections.js'

/**
 * Every section and every tool a deployment registers: Tables on, the coding
 * session operations the production gateway binds (the endpoint builds the
 * same one) and the catalogue reads present. A size ceiling measured on less
 * would pass for a reason that is not true in production. Discovery never
 * calls the gateway's services.
 */
export const fullCodingSessions = createT3CodingSessionToolGateway({} as T3CodingSessionToolGatewayServices)

export const fullCatalogServices = {} as T3CatalogToolServices

export const fullRegistrySections = (skillEvalArm?: SkillEvalArm) =>
  nessieMcpToolSections(fullCodingSessions, fullCatalogServices, { tables: true, skillEvalArm })

const team = (teamId: string, name: string): AgentConnectionTeam => ({ teamId, name } as AgentConnectionTeam)

export type FullRegistryClient = {
  client: Client
  /** The text of a tool result and its parsed JSON. */
  call: (name: string, args?: Record<string, unknown>) =>
    Promise<{ text: string; isError: boolean; payload: Record<string, unknown> }>
  close: () => Promise<void>
}

/**
 * A connected SDK client over the whole registry, holding `scopes`, in one or
 * two teams, served one evaluation arm of the skill pilot when one is named.
 */
export const connectFullRegistry = async (options: {
  scopes?: AgentAccessScope[]
  skillEvalArm?: SkillEvalArm
  teams?: number
  /** A fixed team URL (`/mcp/teams/<id>`): the endpoint reaches this team only. */
  pathTeamId?: string
} = {}): Promise<FullRegistryClient> => {
  const teams = [team('team-a', 'Team A'), team('team-b', 'Team B')].slice(0, options.teams ?? 1)
  const connection: McpConnection = {
    teams: options.pathTeamId ? teams.filter(({ teamId }) => teamId === options.pathTeamId) : teams,
    ...(options.pathTeamId ? { pathTeamId: options.pathTeamId } : {}),
    tablesEnabled: true,
    scopes: options.scopes ?? [],
    contextIn: async () => ({ context: { scopes: options.scopes ?? [] } as unknown as McpToolContext }),
    ...(options.skillEvalArm ? { skillEvalArm: options.skillEvalArm } : {}),
  }
  const server = buildNessieMcpServer(connection, fullCodingSessions, fullCatalogServices)
  const client = new Client({ name: 'full-registry-fixture', version: '1' })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  await client.connect(clientTransport)
  return {
    client,
    call: async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      const text = (result.content as { type: string; text: string }[])
        .filter(part => part.type === 'text').map(part => part.text).join('')
      return { text, isError: result.isError === true, payload: JSON.parse(text) as Record<string, unknown> }
    },
    close: async () => {
      await client.close()
      await server.close()
    },
  }
}
