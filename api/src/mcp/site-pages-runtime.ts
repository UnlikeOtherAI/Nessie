import { attachOwnedPage, withCloudBrowserSessionControlLock } from '@nessie/browser-cloud'
import { SITE_PAGE_MCP_PROTOCOL, type WebPageToolName } from '@nessie/site-agent-browser/page-tools'

import { agentHasBrowserOpenGrant, loadViewableSession } from '../routes/browser-cloud-access.js'
import { withLiveBrowserSession } from '../routes/browser-cloud-live-session.js'
import type { RouteDeps } from '../routes/types.js'
import { siteBrowserRecovery } from './site-pages-recovery.js'
import type { McpToolContext } from './tool-context.js'

type Operations = {
  attach: typeof attachOwnedPage
  grant: typeof agentHasBrowserOpenGrant
  session: typeof loadViewableSession
  live: typeof withLiveBrowserSession
  lock: typeof withCloudBrowserSessionControlLock
}
const operations: Operations = { attach: attachOwnedPage, grant: agentHasBrowserOpenGrant,
  session: loadViewableSession, live: withLiveBrowserSession, lock: withCloudBrowserSessionControlLock }
type Target = { installationId: string; browserSessionId: string }
const unavailable = () => ({ error: 'SITE_BROWSER_UNAVAILABLE',
  message: siteBrowserRecovery })
const teamRequired = () => ({ error: 'TEAM_REQUIRED', message: 'Select a team for website tools.' })

/** Fixed SDK dispatch, never a model-provided script, selector, URL or CDP method. */
export const sitePageExpression = (input: {
  origin: string; installationId: string; tool: WebPageToolName; arguments: Record<string, unknown>
}): string => `(async () => {
  const input = JSON.parse(${JSON.stringify(JSON.stringify(input))});
  if (location.origin !== input.origin) return {error:'SITE_ORIGIN_MISMATCH'};
  const bridge = window.NessieSiteAgent?.mcp;
  const description = bridge?.describe();
  if (!description || description.protocol !== ${JSON.stringify(SITE_PAGE_MCP_PROTOCOL)}
    || description.installationId !== input.installationId || description.origin !== input.origin
    || !description.tools.some(tool => tool.name === input.tool)) return {error:'SITE_TOOLS_UNAVAILABLE'};
  const result = await bridge.call(input.tool, input.arguments);
  if (location.origin !== input.origin) return {error:'SITE_ORIGIN_CHANGED',outcome:'unknown',retry:false};
  if (JSON.stringify(result).length > 64000) return {error:'SITE_RESULT_TOO_LARGE',outcome:'unknown',retry:false};
  return result;
})()`

/** Registered website tools over the browser's existing ownership and control boundary. */
export const createSitePagesRuntime = (
  deps: Pick<RouteDeps, 'prisma' | 'encryptionKeyRing' | 'isAgentAccessibleToActor'>,
  overrides: Partial<Operations> = {},
) => {
  const ops = { ...operations, ...overrides }
  const { prisma } = deps
  const installation = (context: McpToolContext, publicId: string) => prisma.siteAgentInstallation.findFirst({
    where: { publicId, organizationId: context.actorContext.tenant.organizationId,
      teamId: context.actorContext.tenant.teamId, conversationEnabled: true, state: 'draft', deletedAt: null,
      agent: { deletedAt: null } },
    select: { publicId: true, name: true, frontendOrigin: true, agentId: true },
  })
  const session = async (database: RouteDeps['prisma'], context: McpToolContext, sessionId: string) => {
    const row = await ops.session(database, { actorContext: context.actorContext, sessionId })
    if (!row || !row.canControl || row.status !== 'active' || row.expiresAt <= new Date()
      || row.controlLeaseActive || !(await ops.grant(database, {
        agentId: row.agentId, organizationId: context.actorContext.tenant.organizationId,
      }))) return null
    return row
  }
  return {
    sessions: async (context: McpToolContext) => {
      if (!context.actorContext.tenant.teamId) return teamRequired()
      const pageSize = 50
      const visible = []
      let before: { id: string; startedAt: Date } | undefined
      while (visible.length < pageSize) {
        const rows = await prisma.cloudBrowserSession.findMany({
          where: { organizationId: context.actorContext.tenant.organizationId,
            status: 'active', expiresAt: { gt: new Date() },
            OR: before && [
              { startedAt: { lt: before.startedAt } },
              { startedAt: before.startedAt, id: { lt: before.id } },
            ] },
          select: { id: true, startedAt: true }, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: pageSize,
        })
        for (const row of rows) {
          const current = await session(prisma, context, row.id)
          if (current) visible.push({ browserSessionId: current.id, agentId: current.agentId,
            expiresAt: current.expiresAt.toISOString() })
          if (visible.length === pageSize) break
        }
        if (rows.length < pageSize) break
        before = rows.at(-1)
      }
      return visible.length ? { sessions: visible } : { sessions: visible, message: siteBrowserRecovery }
    },
    call: async (context: McpToolContext, target: Target, tool: WebPageToolName,
      args: Record<string, unknown>) => {
      if (!context.actorContext.tenant.teamId) return teamRequired()
      const site = await installation(context, target.installationId)
      const current = await session(prisma, context, target.browserSessionId)
      if (!site || !current || !(await deps.isAgentAccessibleToActor(context.actorContext, site.agentId))) {
        return unavailable()
      }
      // Connecting never holds the control lock. Both the browser lease and the
      // registration are re-read after waiting behind a worker or a person's input.
      const result = await ops.live(prisma, { encryptionSecret: deps.encryptionKeyRing,
        sessionId: current.id }, (cdp) => {
        let disconnected = false
        void cdp.closed.then(() => { disconnected = true })
        return ops.lock(prisma, { sessionId: current.id }, async (tx) => {
        const fresh = await session(tx as RouteDeps['prisma'], context, current.id)
        const registered = await tx.siteAgentInstallation.findFirst({
          where: { publicId: site.publicId, organizationId: context.actorContext.tenant.organizationId,
            teamId: context.actorContext.tenant.teamId, conversationEnabled: true, state: 'draft', deletedAt: null,
            frontendOrigin: site.frontendOrigin, agent: { deletedAt: null } },
          select: { id: true },
        })
        if (!fresh || !registered || disconnected
          || !(await deps.isAgentAccessibleToActor(context.actorContext, site.agentId))) return unavailable()
        await ops.attach(tx, { cdp, sessionId: fresh.id })
        if (disconnected) return unavailable()
        const response = await cdp.call('Runtime.evaluate', {
          expression: sitePageExpression({ origin: site.frontendOrigin, installationId: site.publicId,
            tool, arguments: args }),
          awaitPromise: true, returnByValue: true, silent: true,
        }, { sessionId: cdp.pageSessionId() })
        if (response.exceptionDetails) return { error: 'SITE_DELIVERY_UNKNOWN', outcome: 'unknown', retry: false }
        const value = response.result as { value?: unknown } | undefined
        return value?.value ?? { error: 'SITE_DELIVERY_UNKNOWN', outcome: 'unknown', retry: false }
        })
      })
      return result ?? { error: 'SITE_DELIVERY_UNKNOWN', outcome: 'unknown', retry: false }
    },
  }
}
export type McpSitePagesRuntime = ReturnType<typeof createSitePagesRuntime>
