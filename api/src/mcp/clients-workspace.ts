import { getParseErrorMessage, normalizeObjectSchema, safeParseAsync } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type { AgentAccessScope } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { commsStagesReaderFor } from '../routes/comms/overview.js'
import type { RouteDeps } from '../routes/types.js'
import type { ClientsWorkspace } from '../services/comms/clients-management.js'
import { checkPolicy } from '../services/policy.js'
import { getTask } from '../services/tasks.js'
import { createMcpClientsRuntime, type McpClientsRuntime } from './clients-runtime.js'
import { McpScopeError } from './scopes.js'
import { McpImageResult, type McpToolContext, type McpToolDefinition } from './tool-context.js'
import { nessieMcpToolSections } from './tool-sections.js'

/**
 * The rest of Clients for an agent inside Nessie: the paired MCP server's own
 * Clients tools, run as the live requesting person.
 *
 * Each of those tools is already an adapter over the function a person's click
 * calls, with its own scope check, schema and refusals. Running them here,
 * rather than writing an agent tool per page, is what keeps the two from
 * drifting: a Clients action gains an agent the day it gains an MCP tool, and
 * neither can do what the person could not.
 *
 * Three things are held back. **Sending**: the scopes these run with never
 * include `clients_send`, so a tool that messages a customer, places a call or
 * buys a number refuses, as it does for a program without that scope. **A
 * person's own mail**: the mailbox tools ask the per-program selection, which
 * an agent run does not hold, so they answer for team mailboxes only; an agent
 * has `clients_email_account_manage` for the rest. **Knowledge pages**: the
 * knowledge provider is the MCP endpoint's own, so the few Clients tools that
 * write one say they are unavailable.
 */

const READ: AgentAccessScope[] = ['clients_read']
const CHANGE: AgentAccessScope[] = ['clients_read', 'clients_write']

const refusal = (code: string, error: string, more: Record<string, unknown> = {}) => ({ code, error, ...more })

const schemaOf = (tool: McpToolDefinition) => {
  const schema = normalizeObjectSchema(tool.inputSchema)
  return schema
    ? { ...toJsonSchemaCompat(schema, { strictUnions: true, pipeStrategy: 'input' }), type: 'object' }
    : { type: 'object', properties: {} }
}

export const createClientsWorkspace = (
  deps: RouteDeps,
  /** The MCP endpoint's own runtime where the composition root has one; else one without provider clients. */
  clients: McpClientsRuntime = createMcpClientsRuntime(deps,
    { meta: null, sms: null, stages: commsStagesReaderFor(deps) }),
): ClientsWorkspace => {
  const sections = nessieMcpToolSections().filter((section) => section.id.startsWith('clients-'))
  const tools = new Map(sections.flatMap((section) => section.tools.map((tool) => [tool.name, tool] as const)))
  const contextFor = (actor: AuthorizedActionContext, scopes: AgentAccessScope[]): McpToolContext => ({
    actorContext: actor,
    adminOrigin: resolveAdminOrigin(deps.config),
    checkPolicy: (client, who, resourceType, action) => checkPolicy(client, who, resourceType, action),
    clients,
    encryptionKeyRing: deps.encryptionKeyRing,
    fileService: deps.fileService,
    getTask: async (taskId) => getTask(deps.prisma, taskId, actor.tenant.organizationId,
      await deps.taskVisibilityFor(actor), actor.actor.actorId, actor.actionContext.uoaIdentity,
      deps.personDisplays) as never,
    humanAuthority: deps.humanAuthority,
    isProjectAccessibleToActor: deps.isProjectAccessibleToActor,
    // The knowledge provider registers its hooks once, in the MCP endpoint; a second one here would
    // register them again. The few Clients tools that write Knowledge pages say they are unavailable.
    knowledge: null,
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    realtime: deps.realtimeHub,
    scopes,
    spreadsheet: null,
    // An agent's change is not a person at a screen: it starts no ticket work.
    taskEventOrigin: { kind: 'system' },
    uoaAssuranceResolver: deps.uoaAssuranceResolver,
  })
  return {
    list: (sectionId) => {
      if (sectionId === undefined) {
        return { sections: sections.map(({ id, title, skill, tools: listed }) =>
          ({ id, title, when: skill.when, tools: listed.length })) }
      }
      const section = sections.find(({ id }) => id === sectionId)
      if (!section) {
        return refusal('SECTION_NOT_FOUND', 'That section is unavailable. Use an id from tools_list.',
          { sections: sections.map(({ id }) => id) })
      }
      return { section: section.id, title: section.title,
        tools: section.tools.map(({ name, title, effect }) => ({ name, title, effect })) }
    },
    describe: (names) => {
      const described = []
      for (const name of new Set(names)) {
        const tool = tools.get(name)
        if (!tool) return refusal('TOOL_NOT_FOUND', 'That tool is unavailable. Use a name from tools_list.', { name })
        described.push({ name, title: tool.title, effect: tool.effect, description: tool.description,
          inputSchema: schemaOf(tool) })
      }
      return { tools: described }
    },
    run: async (actor, effect, name, args) => {
      const tool = tools.get(name)
      if (!tool) return refusal('TOOL_NOT_FOUND', 'That tool is unavailable. Use a name from tools_list.', { name })
      const expectedEffect = tool.effectForInput?.(args) ?? tool.effect
      if (expectedEffect !== effect) {
        return refusal('TOOL_EFFECT_MISMATCH', `${name} is a ${expectedEffect}: run it with the ${expectedEffect} action.`,
          { effect: expectedEffect })
      }
      const schema = normalizeObjectSchema(tool.inputSchema)
      const parsed = schema ? await safeParseAsync(schema, args) : { success: true as const, data: {} }
      if (!parsed.success) {
        return refusal('INVALID_ARGUMENTS', `Invalid arguments for ${name}: ${getParseErrorMessage(parsed.error)}`)
      }
      try {
        const payload = await tool.run(contextFor(actor, effect === 'read' ? READ : CHANGE),
          parsed.data as Record<string, unknown>)
        return payload instanceof McpImageResult ? payload.metadata : payload
      } catch (error) {
        if (!(error instanceof McpScopeError)) throw error
        return refusal('STAYS_WITH_THE_PERSON',
          `${name} needs ${error.required}, which an agent's Clients tools never hold: sending to a customer, `
          + 'placing a call or buying a number is done by the person, or through their own approval card.')
      }
    },
  }
}
