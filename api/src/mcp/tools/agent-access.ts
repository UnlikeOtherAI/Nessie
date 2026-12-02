import { ExecutorError, listVisibleExecutors } from '@nessie/executor-manage'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { findEntitledAgent, stripProtectedAgentToolPolicy } from '@nessie/team-admin'
import { z } from 'zod'

import { listExecutorAgentAccess } from '../../services/executor-management-reads.js'
import { listToolRegistry } from '../../services/tool-grants.js'
import { ensureBuiltinToolsRegistered } from '../../services/tools.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { agentId, entitlementScope, NOT_FOUND, withAgents } from './agents.js'

/*
 * What an agent may reach, as tools (docs/standards/paired-agents.md →
 * "Agents"): its tools and explicit grants (the Access tab), its cloud browser
 * (the Browser switch) and the computers it may use (a computer's Agents tab).
 * Each write calls the function that page's control calls, under that
 * control's own authority: an explicit grant, the browser and a computer are
 * an organisation owner's or admin's or the computer's manager's, ordinary
 * tools whoever may edit the agent. Granting reach is a person's act, so an
 * actor that is not a person is refused before anything is read.
 */

/** The tool whose allow is the browser grant; every other browser verb follows it. */
const BROWSER_GRANT_TOOL_ID = 'browser_open'
const LIST_LIMIT = 200

const PERSON_REQUIRED = {
  code: 'PERSON_REQUIRED',
  error: 'Only a person may change what an agent can reach.',
} as const

const isPerson = (context: McpToolContext): boolean => context.actorContext.actor.actorType === 'user'

const executorId = z.string().uuid().describe('A computer id from nessie_agent_computers_list.')
const tools = z.record(z.string().trim().min(1).max(200), z.boolean())
  .refine((value) => Object.keys(value).length <= 500, 'Change at most 500 tools at once.')
  .describe('Ordinary tools by policy key, true to allow and false to refuse. Keys you omit keep their value. '
    + 'An explicit-grant tool is refused here: change it with grants.')
const grants = z.array(z.object({
  toolRegistryEntryId: z.string().uuid().describe('A toolRegistryEntryId from nessie_agent_access_get.'),
  enabled: z.boolean(),
}).strict()).min(1).max(100)
  .refine((rows) => new Set(rows.map((row) => row.toolRegistryEntryId)).size === rows.length,
    'Name each tool once.')
  .describe('Explicit-grant tools, all or nothing. Only an organisation owner or admin may grant them.')

type ToolState = 'allowed' | 'refused' | 'default'
const stateOf = (value: boolean | undefined): ToolState => value === undefined ? 'default' : value ? 'allowed' : 'refused'

/** The registry rows a person may grant from Access: everything but a computer's own logical tools. */
const grantableRegistry = async (context: McpToolContext, organizationId: string) => {
  await ensureBuiltinToolsRegistered(context.prisma, organizationId)
  return (await listToolRegistry(context.prisma, organizationId, {}))
    .filter((row) => row.enabled && row.source !== 'executor')
}

const accessOf = async (context: McpToolContext, actor: AuthorizedActionContext, id: string, query?: string) => {
  const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
  if (!agent) return NOT_FOUND
  const policy = agent.toolPolicy ?? {}
  const manager = isAdminActor(actor) && isPerson(context)
  const base = {
    agentId: agent.id,
    browserEnabled: agent.browserEnabled === true,
    canGrant: manager,
    page: `/admin/agents/${agent.id}?tab=access`,
  }
  // The registry is organisation management; anybody else reads the agent's own policy keys.
  if (!isAdminActor(actor)) return { ...base, toolPolicy: policy }
  const needle = query?.toLowerCase()
  const rows = (await grantableRegistry(context, actor.tenant.organizationId)).filter((row) => !needle
    || row.toolId.toLowerCase().includes(needle) || row.label.toLowerCase().includes(needle))
  return {
    ...base,
    tools: rows.slice(0, LIST_LIMIT).map((row) => ({
      toolRegistryEntryId: row.id, toolId: row.toolId, policyKey: row.policyKey, label: row.label,
      explicitGrant: row.requiresExplicitGrant, state: stateOf(policy[row.policyKey]),
    })),
    truncated: rows.length > LIST_LIMIT,
  }
}

/** One computer's answer for this agent, read through the computer's own Agents tab. */
const computerFor = async (
  context: McpToolContext, actor: AuthorizedActionContext,
  executor: { id: string; label: string; status: string }, agent: { id: string; name: string },
) => {
  try {
    const page = await listExecutorAgentAccess(context.prisma, actor, executor.id, { q: agent.name, limit: 100 })
    const row = page.data.find((entry) => entry.agentId === agent.id)
    return { executorId: executor.id, label: executor.label, status: executor.status, canChange: true,
      allowed: row !== undefined, operations: row?.allowedOperationKeys ?? [] }
  } catch (error) {
    // A computer this person can see but not manage: they cannot see or change its agents.
    if (!(error instanceof ExecutorError)) throw error
    return { executorId: executor.id, label: executor.label, status: executor.status, canChange: false }
  }
}

export const agentAccessTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_agent_access_get', title: 'Read what an agent can reach', effect: 'read',
    description: 'Read an agent\'s tools and its cloud browser, as its Access tab shows them. An organisation '
      + 'owner or admin sees every tool with its toolRegistryEntryId, its policy key, whether it needs an explicit '
      + 'grant and its state (allowed, refused, or default); anybody else sees the agent\'s own policy keys. '
      + '`query` narrows the tools by name. Computers are read with nessie_agent_computers_list.',
    inputSchema: { agentId, query: z.string().trim().min(1).max(200).optional() },
    run: (context, input) => withAgents(context, 'agents_read', (_runtime, actor) =>
      accessOf(context, actor, agentId.parse(input.agentId),
        typeof input.query === 'string' ? input.query : undefined)),
  },
  {
    name: 'nessie_agent_access_set', title: 'Change what an agent can reach', effect: 'write',
    description: 'Change an agent\'s tools or its cloud browser, as its Access tab does. `tools` switches '
      + 'ordinary tools by policy key for anybody who may edit the agent. `grants` switches explicit-grant tools '
      + 'and `browser` turns the cloud browser on or off; both are an organisation owner\'s or admin\'s, and a '
      + 'computer\'s own tools are changed with nessie_agent_computer_access_set. Explicit grants are saved first, '
      + 'all or nothing, then the ordinary tools. Only a person can change this.',
    inputSchema: { agentId, tools: tools.optional(), grants: grants.optional(),
      browser: z.boolean().optional().describe('true allows every browser verb, false takes them all away.') },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      if (!isPerson(context)) return PERSON_REQUIRED
      const id = agentId.parse(input.agentId)
      const ordinary = input.tools === undefined ? undefined : tools.parse(input.tools)
      const entries = input.grants === undefined ? [] : grants.parse(input.grants)
      if (input.browser !== undefined) {
        const browser = z.boolean().parse(input.browser)
        const entry = (await grantableRegistry(context, actor.tenant.organizationId))
          .find((row) => row.builtin && row.toolId === BROWSER_GRANT_TOOL_ID)
        if (!entry) return { code: 'BROWSER_UNAVAILABLE', error: 'The cloud browser is not available here.' }
        if (entries.some((row) => row.toolRegistryEntryId === entry.id)) {
          return { code: 'VALIDATION_ERROR', error: 'Name the browser once: in browser or in grants.' }
        }
        entries.push({ toolRegistryEntryId: entry.id, enabled: browser })
      }
      if (entries.length === 0 && ordinary === undefined) {
        return { code: 'VALIDATION_ERROR', error: 'Provide tools, grants or browser to change.' }
      }
      if (entries.length > 0) await runtime.setToolGrants(actor, id, entries)
      if (ordinary !== undefined) {
        const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
        if (!agent) return NOT_FOUND
        // The PUT replaces the ordinary policy and keeps the stored explicit grants itself.
        const current = await stripProtectedAgentToolPolicy(context.prisma, agent.toolPolicy ?? {})
        if (!await runtime.update(actor, id, { toolPolicy: { ...current, ...ordinary } })) return NOT_FOUND
      }
      return { saved: true, access: await accessOf(context, actor, id) }
    }),
  },
  {
    name: 'nessie_agent_computers_list', title: 'List an agent\'s computers', effect: 'read',
    description: 'List the Nessie Computers this account can see and, for each one it manages, whether the agent '
      + 'may use it and which operations it holds there. A computer it cannot manage says canChange false.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'agents_read', async (_runtime, actor) => {
      const agent = await findEntitledAgent(context.prisma, agentId.parse(input.agentId), entitlementScope(actor))
      if (!agent) return NOT_FOUND
      const executors = await listVisibleExecutors(context.prisma, actor)
      const computers = []
      for (const executor of executors.slice(0, LIST_LIMIT)) {
        computers.push(await computerFor(context, actor, executor, agent))
      }
      return { agentId: agent.id, computers, truncated: executors.length > LIST_LIMIT }
    }),
  },
  {
    name: 'nessie_agent_computer_access_set', title: 'Let an agent use a computer', effect: 'write',
    description: 'Let an agent use a Nessie Computer, or take it away, as the computer\'s Agents tab does. It '
      + 'applies at once and ends the agent\'s open sessions on that computer when access is taken away. Only a '
      + 'person who manages the computer can change this.',
    inputSchema: { agentId, executorId, allowed: z.boolean() },
    run: (context, input) => withAgents(context, 'agents_write', async (runtime, actor) => {
      if (!isPerson(context)) return PERSON_REQUIRED
      const id = agentId.parse(input.agentId)
      const computer = executorId.parse(input.executorId)
      const agent = await findEntitledAgent(context.prisma, id, entitlementScope(actor))
      if (!agent) return NOT_FOUND
      await runtime.setComputerAccess(actor, { agentId: id, executorId: computer,
        state: z.boolean().parse(input.allowed) ? 'allowed' : 'denied' })
      const executor = (await listVisibleExecutors(context.prisma, actor)).find((row) => row.id === computer)
      return { saved: true, computer: executor ? await computerFor(context, actor, executor, agent)
        : { executorId: computer } }
    }),
  },
]
