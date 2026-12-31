import { captureApiFault } from '../lib/api-faults.js'
import type { ConfigurableTeamSection } from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import { boundedCodingSessionToolResult, type CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { McpServer, type RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js'
import { normalizeObjectSchema, safeParseAsync } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import {
  ErrorCode,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ReadResourceRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'

import { chatgptTools } from './chatgpt-catalogue.js'
import {
  selectConnectionTeam,
  teamIdInput,
  teamListTool,
  type McpConnection,
} from './connection-teams.js'
import {
  discoveryInstructions, domainCatalogue, domainNotFound, findSkill, searchCatalogue, sectionAnswer,
  sectionCatalogue, sectionNotFound, skillNotFound, skillToolNames, toolIndex, TOOL_DOMAINS,
} from './discovery.js'
import { McpScopeError, requireScope } from './scopes.js'
import { NESSIE_MCP_SERVER } from './server-identity.js'
import { renderSkill, renderSkillResource } from './skills/render.js'
import type { SectionId } from './skills/skill.js'
import { McpImageResult, type McpToolDefinition, type McpToolEffect } from './tool-context.js'
import { nessieMcpToolSections } from './tool-sections.js'

export { nessieMcpTools } from './tool-sections.js'

// Compact: every byte of whitespace is paid for in every answer.
const toolResult = (payload: unknown, isError?: boolean): CallToolResult => {
  const refusal = typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    && 'error' in payload && payload.error !== undefined ? { ...payload } : undefined
  return {
    content: [{ text: JSON.stringify(payload), type: 'text' }],
    // Tools return policy and access refusals as structured errors the client can act on. A client that
    // reads only structured content replaces an error without any by its own code, and the reason is lost.
    ...(refusal ? { structuredContent: refusal } : {}),
    isError: isError ?? refusal !== undefined,
  }
}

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

/**
 * Past this, Claude Code saves a result to a file instead of showing it. The
 * answer is not cut, because a cut answer reads as a complete one; the warning
 * names the tool, so the log lists the next shapes to bound.
 */
const LARGE_RESULT_CHARACTERS = 50_000

export const noteLargeResult = (name: string, result: CallToolResult): CallToolResult => {
  const characters = result.content.reduce((total, part) => total + (part.type === 'text' ? part.text.length : 0), 0)
  if (characters > LARGE_RESULT_CHARACTERS) {
    console.warn(`[mcp] ${name} returned ${characters} characters of text, over ${LARGE_RESULT_CHARACTERS}`)
  }
  return result
}

const runTool = async (
  section: ConfigurableTeamSection | null, connection: McpConnection,
  tool: McpToolDefinition, input: Record<string, unknown>,
) => noteLargeResult(tool.name, await runAdmittedTool(section, connection, tool, input))

const runAdmittedTool = async (
  section: ConfigurableTeamSection | null, connection: McpConnection,
  tool: McpToolDefinition, input: Record<string, unknown>,
): Promise<CallToolResult> => {
  const { teamId, ...toolInput } = input
  if (connection.requireTeamId && !teamId) return toolResult({ code: 'TEAM_REQUIRED', error: 'Choose a team from nessie_team_list.' }, true)
  // A fixed team URL (`/mcp/teams/<id>`) reaches that team only: another team's id is refused, none means that team.
  const fixed = connection.pathTeamId
  const selected = selectConnectionTeam(connection.teams, teamId ?? fixed)
  if ('error' in selected) return toolResult(selected, true)
  if (fixed && selected.team && selected.team.publicId !== fixed && selected.team.teamId !== fixed) {
    return toolResult({ code: 'TEAM_NOT_CONNECTED',
      error: 'This endpoint reaches one team only. Use the team’s own endpoint for another.' }, true)
  }
  let resolved
  try { resolved = await connection.contextIn(selected.team, section) }
  catch (error) {
    // Anything thrown past here reaches the program verbatim, including database diagnostics.
    console.error(`[mcp] team admission for ${tool.name} failed`, error)
    return toolResult({ code: 'TEAM_UNAVAILABLE', error: 'Team access could not be verified. Retry the call.' }, true)
  }
  if ('error' in resolved) return toolResult(resolved, true)
  try {
    if (tool.requiredScope) requireScope(resolved.context.scopes, tool.requiredScope)
    const { context } = resolved
    const run = async () => tool.run(context, toolInput)
    const payload = connection.runTool ? await connection.runTool(context, tool, toolInput, run) : await run()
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
    // Report the fault through the scrubber and keep the caller's response generic.
    captureApiFault(error, 'mcp', 'tool_execution_failed')
    console.error(`[mcp] tool ${tool.name} failed`, error)
    return toolResult({ error: `The \`${tool.name}\` call failed. The failure was logged.` }, true)
  }
}

const unknownTool = (name: string) => toolResult({
  code: 'MCP_TOOL_NOT_FOUND',
  name,
  error: 'That tool is unavailable. Use nessie_tool_section_get with a section id to find a tool, '
    + 'then with tools set to its name for its effect and input schema.',
}, true)

/** One parse issue as it is read: a parameter's path, such as `rows[2].values.mista`, and why it was refused. */
const inputIssues = (error: unknown): { path: string; message: string }[] => {
  const issues = typeof error === 'object' && error !== null && 'issues' in error ? error.issues : undefined
  if (!Array.isArray(issues)) return [{ path: 'arguments', message: 'Invalid arguments.' }]
  return issues.flatMap((issue: { path?: readonly (string | number)[]; message?: unknown }) => {
    // An issue with no path is about the arguments as a whole.
    const path = (issue.path ?? []).reduce<string>((text, segment) => typeof segment === 'number'
      ? `${text}[${segment}]` : text ? `${text}.${segment}` : String(segment), '')
    return [{ path: path || 'arguments', message: typeof issue.message === 'string' ? issue.message : 'Invalid input' }]
  })
}

/**
 * A runner call whose arguments a tool's schema refuses. Like every tool refusal
 * it is a structured result the model can act on: which parameter, and the
 * section to read it in. A thrown protocol error reached the model as one line.
 */
const inputInvalid = (name: string, section: SectionId, error: unknown): CallToolResult => toolResult({
  code: 'MCP_TOOL_INPUT_INVALID',
  name,
  section,
  issues: inputIssues(error),
  error: `The arguments do not fit ${name}. Each issue names a parameter; read the tool’s inputs with `
    + 'nessie_tool_section_get and tools set to its name.',
}, true)

const registerTool = (
  server: McpServer, tool: Omit<McpToolDefinition, 'run'>,
  run: (input: Record<string, unknown>) => Promise<CallToolResult>,
  strictInput = false,
) => server.registerTool(tool.name, {
  annotations: { ...toolAnnotations(tool.effectForInput ? 'delete' : tool.effect), ...(tool.openWorld ? { openWorldHint: true } : {}) },
  description: tool.description,
  inputSchema: strictInput || tool.strictInput ? z.object(tool.inputSchema).strict() : tool.inputSchema,
  ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
  title: tool.title,
}, run)

/** Build a fresh server per request. The credential and selected team belong to the call. */
export const buildNessieMcpServer = (
  connection: McpConnection, codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices, surface?: 'chatgpt',
): McpServer => {
  const multiTeam = connection.requireTeamId === true || connection.teams.length > 1
  const sections = nessieMcpToolSections(codingSessions, catalogServices,
    { tables: connection.tablesEnabled === true, skillEvalArm: connection.skillEvalArm,
      includeBoardTasks: surface === 'chatgpt' })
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
        : discoveryInstructions(sections, multiTeam),
    },
  )

  // One generic schema for every connection: a fixed team URL must not change what tools/list says.
  // The fixed target is enforced where a call is admitted, in `runAdmittedTool`.
  const teamInput = teamIdInput()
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
      try { return toolResult(teamListTool(await visibleTeams(), connection.teamAccess).run()) }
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
    /** The tool section a tool belongs to, which an input error names as where to read about it. */
    section: SectionId
    tool: McpToolDefinition
    registered: RegisteredTool
  }>()
  for (const { access, id: sectionId, tools } of sections) {
    for (const tool of tools) {
      // The SDK strips unknown fields from raw shapes. Direct calls and runners
      // share the registered schema so they enforce the same strictness.
      const registered = registerTool(server, { ...tool, inputSchema: { ...tool.inputSchema, ...teamInput } },
        input => runTool(access, connection, tool, input), sectionId === 'builds')
      sectionTools.set(tool.name, { access, section: sectionId, tool, registered })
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
  listTool({ ...teamList, effect: 'read', inputSchema: {} },
    async () => toolResult(teamListTool(await visibleTeams(), connection.teamAccess).run()))
  const findSection = (id: string) => sections.find(section => section.id === id)
  const describeTools = (names: readonly string[]): { tools: Record<string, unknown>[] } | { unknown: string } => {
    const tools = []
    for (const name of new Set(names)) {
      const entry = sectionTools.get(name)
      if (!entry) return { unknown: name }
      const { tool: { title, effect, description, outputSchema }, registered } = entry
      tools.push({ name, title, effect, description, inputSchema: inputJsonSchema(registered),
        ...(outputSchema ? { outputSchema: toJsonSchemaCompat(z.object(outputSchema), { strictUnions: true }) } : {}) })
    }
    return { tools }
  }
  listTool({
    name: 'nessie_tool_section_list', title: 'List tool sections', effect: 'read',
    description: 'Browse Nessie tool domains and sections, list one domain’s sections, search sections and tools by '
      + 'keyword, or list one section’s tool names, titles and effects.',
    inputSchema: {
      domain: z.string().min(1).optional().describe('A domain id to list only its sections.'),
      section: z.string().min(1).optional().describe('A section id to list its tool names, titles and effects.'),
      query: z.string().min(1).max(120).optional().describe('Keywords to find matching sections and tools without loading full sections.'),
    },
  }, async ({ domain: domainId, section: sectionId, query }) => {
    const provided = [domainId, sectionId, query].filter(value => value !== undefined).length
    if (provided > 1) {
      return toolResult({
        code: 'MCP_TOOL_SELECTION_REQUIRED',
        error: 'Provide at most one of domain, section or query.',
      }, true)
    }
    if (query !== undefined) {
      return toolResult(searchCatalogue(sections, String(query), connection.scopes))
    }
    if (domainId !== undefined) {
      const domain = TOOL_DOMAINS.find(entry => entry.id === String(domainId))
      if (!domain || !sections.some(section => section.domain === domain.id)) {
        return toolResult(domainNotFound(String(domainId)), true)
      }
      return toolResult({
        domain: domain.id,
        title: domain.title,
        when: domain.when,
        sections: sectionCatalogue(sections, connection.scopes, domain.id),
      })
    }
    if (sectionId === undefined) {
      return toolResult({
        domains: domainCatalogue(sections, connection.scopes),
        sections: sectionCatalogue(sections, connection.scopes),
      })
    }
    const section = findSection(String(sectionId))
    if (!section) return toolResult(sectionNotFound(String(sectionId)), true)
    return toolResult({
      section: section.id, domain: section.domain, title: section.title, tools: toolIndex(section.tools),
    })
  })
  listTool({
    name: 'nessie_tool_section_get', title: 'Read a tool section', effect: 'read',
    description: 'Read one section’s skill (what it is for, its things and where their ids come from, its rules) '
      + 'with its tool index, or the descriptions, effects and input schemas of named tools.',
    inputSchema: {
      section: z.string().min(1).optional().describe('A section id from nessie_tool_section_list. Omit tools when passing section.'),
      tools: z.array(z.string().min(1)).min(1).optional().describe('Tool names from a section’s index. Omit section when passing tools.'),
    },
  }, async ({ section: sectionId, tools: names }) => {
    if ((sectionId === undefined) === (names === undefined)) {
      return toolResult({ code: 'MCP_TOOL_SELECTION_REQUIRED', error: 'Provide either a section id or a list of tool names.' }, true)
    }
    if (sectionId !== undefined) {
      const section = findSection(String(sectionId))
      return section ? toolResult(sectionAnswer(section, sections))
        : toolResult(sectionNotFound(String(sectionId)), true)
    }
    const described = describeTools(names as string[])
    return 'unknown' in described ? unknownTool(described.unknown) : toolResult(described)
  })
  listTool({
    name: 'nessie_skill_get', title: 'Read a skill', effect: 'read',
    description: 'Read one skill, by section id or workflow skill id, with the descriptions, effects and input '
      + 'schemas of the tools it names. A skill is reference text: it reads no team data and grants nothing.',
    inputSchema: {
      skill: z.string().min(1).describe('A section id, or a workflow skill id from nessie_tool_section_list.'),
    },
  }, async ({ skill: skillId }) => {
    const skill = findSkill(sections, String(skillId))
    if (!skill) return toolResult(skillNotFound(String(skillId)), true)
    const markdown = renderSkill(skill, sections)
    // A placebo's own text names no tool; the schemas beside it are the skill's it stands in for.
    const named = skillToolNames(renderSkill(skill.standsInFor ?? skill, sections))
    const described = describeTools(named.filter(name => sectionTools.has(name)))
    return 'unknown' in described ? unknownTool(described.unknown) : toolResult({ skill: markdown, ...described })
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
      const { tool, section, registered } = entry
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
      // Nothing has run yet: a refused argument has no effect, and the answer names the parameter.
      const parsed = await safeParseAsync(normalizeObjectSchema(registered.inputSchema)!, args)
      if (!parsed.success) return inputInvalid(name, section, parsed.error)
      const toolInput = parsed.data as Record<string, unknown>
      const requiredEffect = tool.effectForInput?.(toolInput) ?? tool.effect
      if (requiredEffect !== effect) return wrongRunner(requiredEffect)
      return runTool(entry.access, connection, tool, toolInput)
    })
  }

  // Keep the SDK's tools/call handler and all registrations. Only replace its list handler
  // and expose build-wide static capability guidance as `skill://` MCP resources (SEP-2640 / P9).
  // Matches `discovery.ts`: resources describe static capabilities per build, while tool
  // execution independently enforces team section and scope entitlement.
  const CANONICAL_SKILL_ID = /^[a-z0-9-]+(?:\.[a-z0-9-]+)?$/
  const RESOURCE_NOT_FOUND = -32002
  const allSkills = sections.flatMap((section) => [section.skill, ...(section.workflows ?? [])])
  server.server.registerCapabilities({
    tools: { listChanged: false },
    resources: { listChanged: false },
  })
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: listed.map(({ name, registered }) => ({
      name, title: registered.title, description: registered.description,
      annotations: registered.annotations, execution: registered.execution, inputSchema: inputJsonSchema(registered),
    })),
  }))
  server.server.setRequestHandler(ListResourcesRequestSchema, () => ({
    resources: allSkills.map((skill) => ({
      uri: `skill://${skill.id}`,
      name: skill.id,
      title: skill.title,
      description: skill.when,
      mimeType: 'text/markdown',
    })),
  }))
  server.server.setRequestHandler(ReadResourceRequestSchema, ({ params }) => {
    const uri = params.uri
    if (!uri.startsWith('skill://')) {
      throw new McpError(ErrorCode.InvalidParams, `Unsupported resource URI: ${uri}`)
    }
    const skillId = uri.slice('skill://'.length)
    if (!CANONICAL_SKILL_ID.test(skillId)) {
      throw new McpError(ErrorCode.InvalidParams, `Malformed skill resource URI: ${uri}`)
    }
    const skill = findSkill(sections, skillId)
    if (!skill) {
      throw new McpError(RESOURCE_NOT_FOUND, skillNotFound(skillId).error, { uri })
    }
    return {
      contents: [{
        uri,
        mimeType: 'text/markdown',
        text: renderSkillResource(skill, sections),
      }],
    }
  })
  return server
}
