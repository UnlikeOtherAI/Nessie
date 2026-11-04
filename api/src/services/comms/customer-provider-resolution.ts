import type { SecretResolver } from '@nessie/mcp-manage'
import type { DeepCrmMcpIdentityService } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { customerProviderForAuthority, type CustomerAuthority, type CustomerProvider } from '@nessie/team-admin'

import { createDeepCrmHumanCall } from './deepcrm-human-call.js'

/** Who is reading: the signed-in person and the request they made. */
export type CustomerViewer = {
  userId: string
  uoaIdentity: UoaSessionIdentity | undefined
  requestId: string
}

export const customerViewer = (actor: AuthorizedActionContext, requestId: string): CustomerViewer => ({
  userId: actor.actor.actorId,
  uoaIdentity: actor.actionContext.uoaIdentity,
  requestId,
})

/**
 * The instance's DeepCRM endpoint and its caller identity. `identity` is null
 * when this deployment holds no DeepCRM app key or UOA signer, and every
 * DeepCRM read then answers `UNAVAILABLE`.
 */
export type DeepCrmConnection = {
  mcpUrl: string
  identity: DeepCrmMcpIdentityService | null
}

/** The deployment's CRM transport, shared by HTTP and MCP composition. */
export const deepCrmConnectionFor = (deps: {
  config: { integrations: { deepCrmMcpUrl: string } }
  deepCrmMcpIdentity?: DeepCrmMcpIdentityService | null
}): DeepCrmConnection => ({
  mcpUrl: deps.config.integrations.deepCrmMcpUrl,
  identity: deps.deepCrmMcpIdentity ?? null,
})

/**
 * A team on DeepCRM needs nothing from its readers but their Nessie sign-in:
 * each call carries Nessie's app key, a delegation UOA mints from the reader's
 * current session for the authority's exact UOA team, and a context attesting
 * that the reader — not an agent — acted (`@nessie/runtime`
 * `deepcrm-mcp-identity`). DeepCRM applies that person's own role, record
 * visibility and redaction to every result.
 */
export const resolveCustomerProvider = (input: {
  authority: CustomerAuthority
  viewer: CustomerViewer
  secretResolver: SecretResolver
  deepCrm: DeepCrmConnection
}): Promise<CustomerProvider> => customerProviderForAuthority({
  authority: input.authority,
  secretResolver: input.secretResolver,
  deepCrmCall: (team) => createDeepCrmHumanCall({ viewer: input.viewer, team, connection: input.deepCrm }),
})
