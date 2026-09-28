import {
  callInstanceTool,
  resolveInstanceMcpTransport,
  type SecretResolver,
} from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'

import { CustomerProviderError, type CustomerProvider } from './customer-provider.js'
import { createDeepCrmCustomerProvider } from './deepcrm-customer.js'
import { createHubSpotCustomerProvider } from './hubspot-customer.js'

export type CustomerAuthority = {
  provider: 'deepcrm' | 'hubspot'
  organizationId: string
  teamId: string
  externalOrgId: string | null
  externalTeamId: string | null
  connectionRef: string
  objectType: string | null
  displayNameAttribute: string | null
  emailAttribute: string | null
  phoneAttribute: string | null
}

const directTokenScope = (authorization: string | undefined): {
  orgId: string
  teamId: string
} | null => {
  if (!authorization?.startsWith('Bearer ')) return null
  const encoded = authorization.slice('Bearer '.length).split('.')[1]
  if (!encoded) return null
  try {
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Record<string, unknown>
    const org = claims.org as Record<string, unknown> | undefined
    const active = claims.active as Record<string, unknown> | undefined
    if (
      claims.product !== 'direct'
      || typeof org?.org_id !== 'string'
      || typeof active?.teamId !== 'string'
      || active.orgId !== org.org_id
    ) return null
    return { orgId: org.org_id, teamId: active.teamId }
  } catch { return null }
}

/**
 * Scope claims are inspected to prevent a mismatched account from being
 * labelled with this authority's key. DeepCRM verifies their signature and
 * current entitlements on every successful MCP call; decoding here never
 * grants access on its own.
 */
export const resolveCustomerProvider = async (input: {
  prisma: PrismaClient
  authority: CustomerAuthority
  userId: string
  secretResolver: SecretResolver
  deepCrmMcpUrl: string
}): Promise<CustomerProvider> => {
  const { authority } = input
  if (authority.provider === 'deepcrm' && (!authority.externalOrgId || !authority.externalTeamId)) {
    throw new CustomerProviderError('UNAVAILABLE', 'This CRM scope needs a linked UOA organisation and team.')
  }
  const scope = {
    orgId: authority.externalOrgId ?? authority.organizationId,
    teamId: authority.externalTeamId ?? authority.teamId,
  }
  if (authority.provider === 'hubspot') {
    const accessToken = await input.secretResolver.resolve(authority.connectionRef)
    if (!accessToken) {
      throw new CustomerProviderError('UNAVAILABLE', 'HubSpot needs a working connection.')
    }
    return createHubSpotCustomerProvider({ ...scope, accessToken })
  }
  if (!authority.objectType || !authority.displayNameAttribute) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM needs its customer schema mapping.')
  }
  const instance = await input.prisma.mcpServerInstance.findFirst({
    where: {
      organizationId: authority.organizationId,
      catalogEntryId: authority.connectionRef,
      scopeType: 'user',
      scopeId: input.userId,
    },
    select: { id: true },
  })
  if (!instance) {
    throw new CustomerProviderError('UNAVAILABLE', 'Connect your DeepCRM account to view customers.')
  }
  const resolved = await resolveInstanceMcpTransport(
    input.prisma,
    instance.id,
    { organizationId: authority.organizationId, userId: input.userId },
    input.secretResolver,
  )
  if (
    !resolved
    || resolved.lifecycleState !== 'active'
    || resolved.authMethod !== 'oauth2'
    || resolved.transport.transport !== 'http'
    || resolved.transport.url !== input.deepCrmMcpUrl
  ) {
    throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM needs a working direct human connection.')
  }
  const authorization = resolved.transport.headers?.Authorization
    ?? resolved.transport.headers?.authorization
  const tokenScope = directTokenScope(authorization)
  if (tokenScope?.orgId !== scope.orgId || tokenScope.teamId !== scope.teamId) {
    throw new CustomerProviderError('UNAUTHORIZED', 'Connect DeepCRM for this exact UOA team.')
  }
  return createDeepCrmCustomerProvider({
    ...scope,
    objectType: authority.objectType,
    displayNameAttribute: authority.displayNameAttribute,
    ...(authority.emailAttribute ? { emailAttribute: authority.emailAttribute } : {}),
    ...(authority.phoneAttribute ? { phoneAttribute: authority.phoneAttribute } : {}),
    call: async (toolName, args) => {
      try {
        const result = await callInstanceTool({
          transport: resolved.transport, toolName, args, timeoutMs: 10000,
        })
        if (Buffer.byteLength(JSON.stringify(result.structuredContent ?? null)) > 1_048_576) {
          throw new CustomerProviderError('INVALID_RESPONSE', 'DeepCRM response exceeded the customer page limit.')
        }
        return result
      } catch (error) {
        if (error instanceof CustomerProviderError) throw error
        throw new CustomerProviderError('UNAVAILABLE', 'DeepCRM is unavailable.')
      }
    },
  })
}
