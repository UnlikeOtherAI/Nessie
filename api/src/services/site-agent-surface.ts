import type { PrismaClient } from '@prisma/client'
import { isOriginAllowed } from '../lib/server-origin-policy.js'
import type { SiteAgentPilotConfig } from './site-agent-pilot-config.js'

type Installation = { id: string; publicId: string; frontendOrigin: string; name?: string
  conversationEnabled?: boolean; agent?: { name: string }
  hostAuthorization?: { enabled: boolean } | null }
export type SiteAgentSurfacePolicy = {
  config: { mode: 'local' | 'hosted' | 'selfHosted' }
  siteAgentPilot?: SiteAgentPilotConfig | null
  siteAgentFrameOrigin?: string | null
  teamHostBaseDomain?: string
}

/** Resolve one live registration before using it for bootstrap, a frame or a session grant. */
export const findSiteAgentInstallation = (prisma: PrismaClient, selector: { id: string } | { publicId: string }) =>
  prisma.siteAgentInstallation.findFirst({ where: {
    ...selector, deletedAt: null, state: 'draft', agent: { deletedAt: null },
  }, select: { id: true, publicId: true, frontendOrigin: true, name: true, conversationEnabled: true,
    agent: { select: { name: true } },
    hostAuthorization: { select: { enabled: true } } } })

/** Only the deployment-selected helper follows Nessie's own configured browser origins. */
export const resolveSiteAgentHostOrigin = (
  policy: SiteAgentSurfacePolicy, installation: Installation, requested?: string,
): string | null => {
  const firstParty = installation.id === policy.siteAgentPilot?.installationId
  const origin = requested ?? (firstParty ? policy.siteAgentPilot!.origin : installation.frontendOrigin)
  let url: URL
  try { url = new URL(origin) } catch { return null }
  if (url.origin !== origin || url.username || url.password || url.search || url.hash
    || (url.protocol !== 'https:' && !(policy.config.mode === 'local' && url.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) return null
  if (!firstParty) return origin === installation.frontendOrigin ? origin : null
  return isOriginAllowed({ origin, mode: 'hosted',
    allowedOrigins: new Set([policy.siteAgentPilot!.origin]), teamHostBaseDomain: policy.teamHostBaseDomain,
  }) ? origin : null
}

export const siteAgentSurface = (policy: SiteAgentSurfacePolicy, installation: Installation, requested?: string) => {
  const hostOrigin = resolveSiteAgentHostOrigin(policy, installation, requested)
  if (!hostOrigin || !policy.siteAgentFrameOrigin) return null
  return { installation, config: { installationPublicId: installation.publicId, hostOrigin,
    frameOrigin: policy.siteAgentFrameOrigin, framePath: `/site-agent/embed/${installation.publicId}`,
    ...(installation.hostAuthorization ? { hostIdentity: true,
      assistantName: installation.conversationEnabled ? installation.agent?.name : installation.name } : {}) },
  // The persisted registration still fences authority and observations. The
  // deployment's browser address is presentation, never a replacement owner.
  pilot: { installationId: installation.id, origin: installation.frontendOrigin },
  firstParty: installation.id === policy.siteAgentPilot?.installationId }
}
