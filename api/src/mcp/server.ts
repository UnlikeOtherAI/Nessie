import type { ConfigurableTeamSection } from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import { boundedCodingSessionToolResult, type CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js'
import { getParseErrorMessage, normalizeObjectSchema, safeParseAsync } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { ErrorCode, ListToolsRequestSchema, McpError, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { chatgptTools } from './chatgpt-catalogue.js'
import {
  selectConnectionTeam,
  teamIdInput,
  teamListTool,
  type McpConnection,
} from './connection-teams.js'
import { McpScopeError } from './scopes.js'
import { NESSIE_MCP_SERVER } from './server-identity.js'
import { McpImageResult, type McpToolDefinition, type McpToolEffect } from './tool-context.js'
import { nessieMcpToolSections } from './tool-sections.js'

export { nessieMcpTools } from './tool-sections.js'

const toolResult = (payload: unknown, isError?: boolean): CallToolResult => ({
  content: [{ text: JSON.stringify(payload, null, 2), type: 'text' }],
  // Tools return policy and access refusals as structured errors the client can act on.
  isError: isError ?? (typeof payload === 'object' && payload !== null && 'error' in payload && payload.error !== undefined),
})

/** The MCP annotations a declared effect means; see `McpToolEffect`. */
export const toolAnnotations = (effect: McpToolEffect) =>
  effect === 'read'
    ? { readOnlyHint: true }
    : { destructiveHint: effect === 'delete', readOnlyHint: false }

const runnerName = (effect: McpToolEffect) => `nessie_tool_run_${effect}`
const runnerTitles = {
  read: 'Run a read tool',
  write: 'Run a write tool',
  delete: 'Run a delete tool',
} satisfies Record<McpToolEffect, string>

const runnerDescriptions = {
  read: 'Run a tool that reads data. Use nessie_tool_section_get for the tool name and its input schema.',
  write: 'Run a tool that creates or changes data. Some tools contact customers or external services. '
    + 'Use nessie_tool_section_get for the tool name and its input schema.',
  delete: 'Run a tool that removes data or access. Use nessie_tool_section_get for the tool name and its input schema.',
} satisfies Record<McpToolEffect, string>

const inputJsonSchema = (tool: RegisteredTool): Tool['inputSchema'] => {
  const schema = normalizeObjectSchema(tool.inputSchema)
  return schema
    ? { ...toJsonSchemaCompat(schema, { strictUnions: true, pipeStrategy: 'input' }), type: 'object' }
    : { type: 'object', properties: {} }
}

const runTool = async (
  section: ConfigurableTeamSection | null, connection: McpConnection,
  tool: McpToolDefinition, input: Record<string, unknown>,
) => {
  const { teamId, ...toolInput } = input
  if (connection.requireTeamId && !teamId) return toolResult({ code: 'TEAM_REQUIRED', error: 'Choose a team from nessie_team_list.' }, true)
  const selected = selectConnectionTeam(connection.teams, teamId)
  if ('error' in selected) return toolResult(selected, true)
  let resolved
  try { resolved = await connection.contextIn(selected.team, section) }
  catch (error) {
    // Anything thrown past here reaches the program verbatim, including database diagnostics.
    console.error(`[mcp] team admission for ${tool.name} failed`, error)
    return toolResult({ code: 'TEAM_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.' }, true)
  }
  if ('error' in resolved) return toolResult(resolved, true)
  try {
    const payload = await tool.run(resolved.context, toolInput)
    if (tool.returnsMcpResult) return boundedCodingSessionToolResult(payload)
    if (payload instanceof McpImageResult) {
      const result = toolResult(payload.metadata)
      return { ...result, content: [...result.content, payload.image] }
    }
    const result = toolResult(payload)
    if (!tool.outputSchema || result.isError) return result
    const structuredContent = z.object(tool.outputSchema).parse(payload)
    return { ...toolResult(structuredContent), structuredContent }
  } catch (error) {
    if (error instanceof McpScopeError) {
      return toolResult({ error: error.message, scope: error.required }, true)
    }
    if (error instanceof UoaRosterIdentityError) {
      return toolResult({ code: 'UOA_SESSION_REQUIRED',
        error: 'Sign in with UnlikeOtherAI and reconnect this agent to read ticket people.' }, true)
    }
    // Log the fault locally. An upstream error string can contain another tenant's data.
    console.error(`[mcp] tool ${tool.name} failed`, error)
    return toolResult({ error: `The \`${tool.name}\` call failed. The failure was logged.` }, true)
  }
}

const unknownTool = (name: string) => toolResult({
  code: 'MCP_TOOL_NOT_FOUND',
  name,
  error: 'That tool is unavailable. Use nessie_tool_section_list to find a tool and nessie_tool_section_get for its effect and input schema.',
}, true)

const registerTool = (
  server: McpServer, tool: Omit<McpToolDefinition, 'run'>,
  run: (input: Record<string, unknown>) => Promise<CallToolResult>,
) => server.registerTool(tool.name, {
  annotations: { ...toolAnnotations(tool.effectForInput ? 'delete' : tool.effect), ...(tool.openWorld ? { openWorldHint: true } : {}) },
  description: tool.description,
  inputSchema: tool.inputSchema,
  ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
  title: tool.title,
}, run)

/** Build a fresh server per request. The credential and selected team belong to the call. */
export const buildNessieMcpServer = (
  connection: McpConnection, codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices, surface?: 'chatgpt',
): McpServer => {
  const multiTeam = connection.requireTeamId || connection.teams.length > 1
  const server = new McpServer(
    {
      icons: [...NESSIE_MCP_SERVER.icons].map((icon) => ({ ...icon, sizes: [...icon.sizes] })),
      name: NESSIE_MCP_SERVER.name,
      title: NESSIE_MCP_SERVER.title,
      version: NESSIE_MCP_SERVER.version,
      websiteUrl: NESSIE_MCP_SERVER.websiteUrl,
    },
    {
      maxToolInputElements: 10_000,
      instructions: surface === 'chatgpt'
        ? 'Use the listed tools for work in a connected Nessie team. Get team IDs with nessie_team_list. '
          + 'Choose a team when several are connected. Customer replies and newsletters are prepared as drafts.'
        : [
        'Nessie is a team workspace for projects and tickets, documents, agents, the team calendar, coding sessions, websites, Finance and customer work. Tables are available where enabled.',
        'Use nessie_tool_section_list to find a tool. Clients has sections for Inbox, Outbox and email, '
        + 'People and CRM, Campaigns, Channels and Phone.',
        'Mail works with live Gmail, Microsoft 365, and IMAP mailboxes available to this connection through '
        + 'mailbox selection or the account’s access setting. Channels · Inbox reads unreads, followed threads, '
        + 'channels and DMs. Clients · Inbox searches customer channel history.',
        'Call nessie_tool_section_get for one section or a list of tool names to read their effects and input schemas.',
        'Pass the tool name and its arguments to nessie_tool_run_read, nessie_tool_run_write or nessie_tool_run_delete, according to its effect.',
        'Use nessie_team_list to find connected teams and nessie_team_target for a team endpoint.' + (multiTeam ? ' Pass teamId alongside name and arguments on every runner call.' : ''),
        'Tools run with the person’s access and the scopes they granted. Messaging customers, including sending newsletters, as well as spending and calls require clients_send.',
        'The person approves provider consent, enters passwords and secrets, pays at checkout, completes carrier verification, and answers requests for human approval.',
        'The person also creates public document links, publishes knowledge pages and hires recruits. Read receipts and typing indicators come from the person’s app.',
        'In Finance the person records money, signs off statements, issues invoices and credits and sends them; those tools answer with the page where they do it.',
      ].join('\n'),
    },
  )

  const sections = nessieMcpToolSections(codingSessions, catalogServices, { tables: connection.tablesEnabled === true })
  const teamInput = connection.pathTeamId
    ? { teamId: z.literal(connection.pathTeamId).optional() } : teamIdInput()
  const visibleTeams = async () => {
    const teams = await connection.listTeams?.() ?? connection.teams
    return connection.pathTeamId
      ? teams.map(team => ({ ...team, publicId: connection.pathTeamId }))
      : teams
  }
  if (surface === 'chatgpt') {
    const teamList = teamListTool(connection.teams)
    server.registerTool(teamList.name, {
      title: teamList.title, description: teamList.description, inputSchema: z.object({}).strict(),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    }, async () => {
      try { return toolResult(teamListTool(await visibleTeams()).run()) }
      catch (error) {
        console.error('[mcp] connected teams could not be read', error)
        return toolResult({ code: 'TEAM_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.' }, true)
      }
    })
    for (const { access, definition, annotations } of chatgptTools(sections)) {
      server.registerTool(definition.name, {
        title: definition.title, description: definition.description, annotations,
        inputSchema: z.object({ ...definition.inputSchema, ...teamInput }).strict(),
        ...(definition.outputSchema ? { outputSchema: definition.outputSchema } : {}),
      }, input => runTool(access, connection, definition, input))
    }
    return server
  }
  const sectionTools = new Map<string, {
    access: ConfigurableTeamSection | null
    tool: McpToolDefinition
    registered: RegisteredTool
  }>()
  for (const { access, tools } of sections) {
    for (const tool of tools) {
      const registered = registerTool(server, { ...tool, inputSchema: { ...tool.inputSchema, ...teamInput } },
        input => runTool(access, connection, tool, input))
      sectionTools.set(tool.name, { access, tool, registered })
    }
  }

  const listed: { name: string; registered: RegisteredTool }[] = []
  const listTool = (
    tool: Omit<McpToolDefinition, 'run'>, run: (input: Record<string, unknown>) => Promise<CallToolResult>,
  ) => {
    listed.push({ name: tool.name, registered: registerTool(server, tool, run) })
  }

  listTool({
    name: 'nessie_team_target', title: 'Target a team', effect: 'read',
    description: 'Get the MCP endpoint for a connected team. On a client with a fixed URL, use the returned runner arguments.',
    inputSchema: { teamId: z.string().min(1).max(256).describe('An id from nessie_team_list.') },
  }, async ({ teamId }) => {
    const selected = selectConnectionTeam(await visibleTeams(), teamId)
    if ('error' in selected) return toolResult(selected, true)
    const targetId = connection.pathTeamId ?? String(teamId)
    const path = `/mcp/teams/${encodeURIComponent(targetId)}`
    return toolResult({ path, endpoint: `${connection.resourceOrigin ?? ''}${path}`,
      runnerArguments: { teamId: targetId },
      instructions: 'Send MCP requests to the team endpoint, or include runnerArguments beside name and arguments on this connection.' })
  })
  const teamList = teamListTool(connection.teams)
  listTool({ ...teamList, effect: 'read', inputSchema: {} }, async () => toolResult(teamListTool(await visibleTeams()).run()))
  listTool({
    name: 'nessie_tool_section_list', title: 'List tool sections', effect: 'read', inputSchema: {},
    description: 'List Nessie tool sections and the names and titles of their tools. Use nessie_tool_section_get for the schemas you need.',
  }, async () => toolResult({
    sections: sections.map(({ id, title, summary, tools }) => ({
      id, title, summary, tools: tools.map(({ name, title }) => ({ name, title })),
    })),
  }))
  listTool({
    name: 'nessie_tool_section_get', title: 'Read tool schemas', effect: 'read',
    description: 'Read the descriptions, effects and available schemas for one section or a list of named tools.',
    inputSchema: {
      section: z.string().min(1).optional().describe('A section id from nessie_tool_section_list. Omit tools when passing section.'),
      tools: z.array(z.string().min(1)).min(1).optional().describe('Tool names from nessie_tool_section_list. Omit section when passing tools.'),
    },
  }, async ({ section: sectionId, tools: names }) => {
    if ((sectionId === undefined) === (names === undefined)) {
      return toolResult({ code: 'MCP_TOOL_SELECTION_REQUIRED', error: 'Provide either a section id or a list of tool names.' }, true)
    }
    const section = sections.find(({ id }) => id === sectionId)
    if (sectionId !== undefined && !section) {
      return toolResult({ code: 'MCP_TOOL_SECTION_NOT_FOUND', section: sectionId,
        error: 'That section is unavailable. Use a section id from nessie_tool_section_list.' }, true)
    }
    const selected = section ? section.tools.map(({ name }) => name) : names as string[]
    const tools = []
    for (const name of new Set(selected)) {
      const entry = sectionTools.get(name)
      if (!entry) return unknownTool(name)
      const { tool: { title, effect, description, outputSchema }, registered } = entry
      tools.push({ name, title, effect, description, inputSchema: inputJsonSchema(registered),
        ...(outputSchema ? { outputSchema: toJsonSchemaCompat(z.object(outputSchema), { strictUnions: true }) } : {}) })
    }
    return toolResult({ tools })
  })

  for (const effect of ['read', 'write', 'delete'] as const) {
    listTool({
      name: runnerName(effect), title: runnerTitles[effect], effect, openWorld: true,
      description: runnerDescriptions[effect],
      inputSchema: {
        name: z.string().min(1).describe('A tool name from nessie_tool_section_get.'),
        arguments: z.record(z.unknown()).describe('The named tool’s inputs. On a multi-team connection, pass teamId on the runner call.'),
        ...teamInput,
      },
    }, async input => {
      const name = input.name as string
      const entry = sectionTools.get(name)
      if (!entry) return unknownTool(name)
      const { tool, registered } = entry
      const wrongRunner = (requiredEffect: McpToolEffect) => {
        const runner = runnerName(requiredEffect)
        return toolResult({ code: 'MCP_TOOL_EFFECT_MISMATCH', name, effect: requiredEffect, runner,
          error: `Use ${runner} for ${name}.` }, true)
      }
      if (!tool.effectForInput && tool.effect !== effect) return wrongRunner(tool.effect)
      // Apply the SDK's input parsing to the target before entering the same adapter as a direct call.
      const args = { ...input.arguments as Record<string, unknown> }
      if (args.teamId !== undefined && args.teamId !== input.teamId && args.teamId !== connection.pathTeamId) {
        return toolResult({ code: 'TEAM_TARGET_CONFLICT', error: 'Pass the intended teamId beside name and arguments.' }, true)
      }
      if (input.teamId !== undefined) args.teamId = input.teamId
      const parsed = await safeParseAsync(normalizeObjectSchema(registered.inputSchema)!, args)
      if (!parsed.success) {
        throw new McpError(ErrorCode.InvalidParams,
          `Input validation error: Invalid arguments for tool ${name}: ${getParseErrorMessage(parsed.error)}`)
      }
      const toolInput = parsed.data as Record<string, unknown>
      const requiredEffect = tool.effectForInput?.(toolInput) ?? tool.effect
      if (requiredEffect !== effect) return wrongRunner(requiredEffect)
      return runTool(entry.access, connection, tool, toolInput)
    })
  }

  // Keep the SDK's tools/call handler and all registrations. Only replace its list handler.
  server.server.registerCapabilities({ tools: { listChanged: false } })
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listed.map(({ name, registered }) => ({
      name, title: registered.title, description: registered.description,
      annotations: registered.annotations, execution: registered.execution, inputSchema: inputJsonSchema(registered),
    })),
  }))
  return server
}
