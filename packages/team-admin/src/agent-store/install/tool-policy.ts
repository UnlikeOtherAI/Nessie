import type { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { mcpToolPolicyDefault, type AgentInstallBody, type AgentListingAppNeed } from '@nessie/schemas'

import { AgentToolPolicyError, assertGenericAgentToolPolicyInput } from '../../agent-tool-policy-core.js'
import { AgentStoreError } from '../errors.js'
import { APP_TOOL_ROW_SELECT, appToolRowsWhere } from '../publish/agent-facts.js'
import type { AgentSnapshotConfig } from '../snapshot-config.js'

const choiceInvalid = (details: Record<string, string[]>): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_INSTALL_CHOICE_INVALID', 'Choose only what this listing offers.', details)

const BUILTIN_BY_ID = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

/** On only when the policy says `true` — an explicit grant or a project board tool. */
const builtinIsAllowMode = (toolId: string): boolean => {
  const tool = BUILTIN_BY_ID.get(toolId)
  return tool?.requiresExplicitGrant === true || tool?.projectDelegatedOnly === true
}

/**
 * A connected app's tools the new agent is not to use: every tool of this
 * team's connected apps that is on by default and is not one of `kept`'s,
 * switched off by this organisation's registry ids. A tool that needs its own
 * explicit grant is left alone: Access grants it.
 */
export const connectedAppToolsLeftOff = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string },
  kept: ReadonlyMap<string, ReadonlySet<string>>,
): Promise<Record<string, boolean>> => {
  const policy: Record<string, boolean> = {}
  const rows = await prisma.toolRegistryEntry.findMany({ select: APP_TOOL_ROW_SELECT, where: appToolRowsWhere(place) })
  for (const row of rows) {
    if (mcpToolPolicyDefault(row.metadata, row.scopeKey).allowMode) continue
    const app = row.mcpInstance?.catalogEntry?.slug
    if (!app || !kept.get(app)?.has(row.toolId)) policy[row.id] = false
  }
  return policy
}

/**
 * The new agent's tool policy, from the installer's ticks: a ticked tool that
 * is off until granted is switched on; an unticked one on by default is
 * switched off; a connected app left unticked has its default-on tools
 * switched off by this organisation's registry ids. Anything the listing did
 * not offer, or a key only a grant may set, is refused.
 */
export const buildInstalledToolPolicy = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string },
  config: AgentSnapshotConfig,
  apps: readonly AgentListingAppNeed[],
  body: AgentInstallBody,
): Promise<Record<string, boolean>> => {
  const offered = new Set(config.tools.map((tool) => tool.id))
  const connected = new Set(apps.filter((app) => app.state === 'connected').map((app) => app.catalogueKey))
  const tools = body.tools.filter((id) => !offered.has(id))
  const unavailable = body.apps.filter((key) => !connected.has(key))
  if (tools.length > 0 || unavailable.length > 0) throw choiceInvalid({ apps: unavailable, tools })
  const ticked = new Set(body.tools)
  const policy: Record<string, boolean> = {}
  for (const tool of config.tools) {
    if (ticked.has(tool.id) && builtinIsAllowMode(tool.id)) policy[tool.id] = true
    else if (!ticked.has(tool.id) && !builtinIsAllowMode(tool.id)) policy[tool.id] = false
  }
  const selectedApps = new Map(config.apps.filter((app) => body.apps.includes(app.catalogueKey))
    .map((app) => [app.catalogueKey, new Set(app.toolIds)]))
  Object.assign(policy, await connectedAppToolsLeftOff(prisma, place, selectedApps))
  try {
    await assertGenericAgentToolPolicyInput(prisma, policy)
  } catch (error) {
    if (error instanceof AgentToolPolicyError) throw choiceInvalid({ tools: Object.keys(policy) })
    throw error
  }
  return policy
}
