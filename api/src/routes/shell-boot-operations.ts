import { createApiFailure, type ApiFailure } from '../lib/api.js'
import { BILLING_ACCESS_REFUSAL } from '../lib/billing-access-hook.js'
import { readAuthMe } from './auth-me.js'
import { readBillingAccess } from './billing-organisation.js'
import { billingFailureOf } from './billing-request.js'
import { readCurrentThemes, themeFailureOf } from './custom-themes.js'
import { CurrentOrganizationNotFoundError, readCurrentOrganization } from './organizations.js'
import { readTenantTeam, tenantTeamFailureOf } from './tenant-hosts.js'
import { readSiteAgentPilot, SiteAgentPilotOriginError } from './site-agent-pilot.js'
import { siteAgentFailureOf } from './site-agent-conversation.js'
import { registerShellBootRoute, type ShellBootOperations, type ShellBootReadError } from './shell-boot.js'
import type { FastifyInstance } from 'fastify'
import type { RouteDeps } from './types.js'

/** The individual routes and boot share their response builders and typed failures. */
export const createShellBootOperations = (deps: RouteDeps): ShellBootOperations => ({
  me: (read) => readAuthMe(deps, read),
  organization: (read) => readCurrentOrganization(deps, read),
  themes: (read) => readCurrentThemes(deps, read),
  billingAccess: (read) => read.actor.actionContext.uoaIdentity
    ? readBillingAccess(deps, read) : Promise.resolve(null),
  tenantTeam: (read) => read.host
    ? readTenantTeam(deps, { ...read, host: read.host }) : Promise.resolve({ team: null }),
  siteAgentPilot: (read) => readSiteAgentPilot(deps, read),
})

export const shellBootFailureOf = ({ member, cause }: ShellBootReadError): ApiFailure | null => {
  if (member === 'organization' && cause instanceof CurrentOrganizationNotFoundError) {
    return createApiFailure(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found')
  }
  if (member === 'siteAgentPilot' && cause instanceof SiteAgentPilotOriginError) {
    return createApiFailure(403, 'ORIGIN_FORBIDDEN', 'Use the configured Nessie application.')
  }
  if (member === 'themes') return themeFailureOf(cause)
  if (member === 'billingAccess') return billingFailureOf(cause)
  if (member === 'tenantTeam') return tenantTeamFailureOf(cause)
  if (member === 'siteAgentPilot') return siteAgentFailureOf(cause)
  return null
}

export const registerShellBoot = (app: FastifyInstance, deps: RouteDeps): void => {
  registerShellBootRoute(app, deps, createShellBootOperations(deps), BILLING_ACCESS_REFUSAL, shellBootFailureOf)
}
