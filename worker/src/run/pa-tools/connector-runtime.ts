import { CONNECTOR_CREDENTIAL_CAPTURE_INSTRUCTION } from '@nessie/runtime'
import {
  resolveMcpUserAccess,
  mcpRoleFromRoles,
  testInstance,
  type McpUserAccess,
} from '@nessie/mcp-manage'
import type { AuthorizedActionContext } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'
import { truncate } from './tool-output.js'

export type ConnectorToolContext = {
  actorContext: AuthorizedActionContext
  organizationId: string
  userId: string
  access: McpUserAccess
}

export const buildConnectorContext = async (
  context: BuiltinToolRuntimeContext,
): Promise<ConnectorToolContext> => {
  const member = await resolveLiveActingMember(context)
  const { userId, organizationId, teamId } = member
  const access = await resolveMcpUserAccess(context.prisma, organizationId, userId, teamId,
    mcpRoleFromRoles([member.role]), member.actorContext)
  return {
    // Catalog/instance writes must be attributed to the acting USER (FKs point
    // at the users table), not the assistant agent actor executing the run.
    actorContext: {
      ...member.actorContext,
      actor: { ...member.actorContext.actor, roles: access.role ? [access.role] : [] },
    },
    organizationId,
    userId,
    access,
  }
}

export const describeAuth = (authMethod: string, authHint: string | null): string => {
  if (authMethod === 'none') return authHint ?? 'no credential needed'
  const hint = authHint ? ` — ${authHint}` : ''
  if (authMethod === 'oauth2') {
    return `sign-in based (OAuth)${hint}`
  }
  return `requires a credential (${authMethod})${hint}`
}

export const runTestAndDescribe = async (
  context: BuiltinToolRuntimeContext,
  organizationId: string,
  instanceId: string,
  probeUserId: string,
  probeTeamId: string,
  sourceActor: AuthorizedActionContext,
): Promise<string> => {
  try {
    const tested = await testInstance(context.prisma, organizationId, instanceId, {
      secretResolver: context.mcpSecrets?.resolver,
      sourceActor, probeUserId, probeTeamId,
    })
    const tools = Array.isArray(tested.discoveredTools)
      ? (tested.discoveredTools as Array<{ name?: string }>)
          .map((tool) => tool?.name)
          .filter((name): name is string => typeof name === 'string')
      : []
    const toolList = tools.length > 0 ? ` Tools: ${tools.slice(0, 20).join(', ')}` : ''
    return `Connection OK — ${tools.length} tool(s) discovered and registered.${toolList}`
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return `Connection test failed: ${truncate(message, 300)}. `
      + 'Check the reported error before changing credentials. OAuth uses connector_authorize; '
      + 'if a non-OAuth credential needs repair: ' + CONNECTOR_CREDENTIAL_CAPTURE_INSTRUCTION
  }
}
