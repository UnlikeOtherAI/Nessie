import { createT3CodingSessionToolGateway } from '@nessie/executor-manage'
import type { AuthorizedActionContext, ConfigurableTeamSection, HomeWidgetContent, HomeWidgetSource,
  HomeWidgetSourceContent } from '@nessie/schemas'
import type { AgentAccessScope } from '@prisma/client'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'

import { captureApiFault } from '../../lib/api-faults.js'
import { resolvePublicOrigin } from '../../lib/public-origin.js'
import { McpScopeError } from '../../mcp/scopes.js'
import { teamToolRefusal } from '../../mcp/team-refusal.js'
import { McpImageResult, type McpToolContext, type McpToolDefinition } from '../../mcp/tool-context.js'
import type { McpToolContexts } from '../../mcp/tool-contexts.js'
import { nessieMcpToolSections } from '../../mcp/tool-sections.js'
import type { RouteDeps } from '../../routes/types.js'
import { homeWidgetOwnSources } from './own-sources.js'
import { fillHomeWidgetArguments, keepHomeWidgetValues, type HomeWidgetClock } from './values.js'

/** The person's own reads. No write scope: a widget can change nothing, whatever a design says. */
const READ_SCOPES: AgentAccessScope[] = ['boards_read', 'documents_read', 'clients_read', 'coding_sessions_read',
  'agents_read', 'calendar_read', 'mail_read', 'channels_read', 'finance_read']

/** `website` drives an open browser, and approvals have a source of their own (`own-sources.ts`). */
const LEFT_OUT = new Set(['website', 'approvals', 'team'])

const SOURCE_TIMEOUT_MS = 12_000

export type HomeWidgetTool = { access: ConfigurableTeamSection | null; section: string; tool: McpToolDefinition }

/** The Nessie tools that only read, with the section each is in. */
export const homeWidgetTools = (tables: boolean): Map<string, HomeWidgetTool> => new Map([
  ...nessieMcpToolSections(undefined, undefined, { tables })
    .filter(section => !LEFT_OUT.has(section.id))
    .flatMap(({ access, id, tools }) => tools
      .filter(tool => tool.effect === 'read' && !tool.effectForInput && !tool.returnsMcpResult)
      .map((tool): [string, HomeWidgetTool] => [tool.name, { access, section: id, tool }])),
  ...homeWidgetOwnSources.map(({ access, tool }): [string, HomeWidgetTool] =>
    [tool.name, { access, section: 'nessie', tool }]),
])

type Problem = NonNullable<HomeWidgetSourceContent['error']>
export type HomeWidgetAnswer = { ok: true; answer: unknown } | { ok: false; error: Problem; reason: string }

const refused = (answer: unknown): { error: Problem; reason: string } | null => {
  if (typeof answer !== 'object' || answer === null || !('error' in answer) || answer.error === undefined) return null
  const { status, code, error } = answer as { status?: unknown; code?: unknown; error: unknown }
  const noAccess = status === 403 || status === 404 || code === 'NOT_FOUND' || code === 'TEAM_SECTION_DENIED'
    || code === 'SUPERVISED_MEMBER'
  return { error: noAccess ? 'no_access' : 'unavailable', reason: typeof error === 'string' ? error : JSON.stringify(error) }
}

const withinTime = async <T>(work: Promise<T>): Promise<T | 'late'> => {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([work, new Promise<'late'>(resolve => {
      timer = setTimeout(() => resolve('late'), SOURCE_TIMEOUT_MS)
    })])
  } finally { clearTimeout(timer) }
}

/**
 * Reads what widgets show, as the person they belong to: the same tools a
 * paired program runs, behind the same section, supervision and record checks,
 * with only the read scopes.
 */
export const createHomeWidgetReader = (deps: RouteDeps, contexts: McpToolContexts) => {
  const tools = homeWidgetTools(deps.teamData?.settings.enabled === true)

  const contextFor = (
    request: FastifyRequest, actor: AuthorizedActionContext,
    /** Admit the person again before mail leaves the server; null once they may no longer read. */
    readmit: () => Promise<AuthorizedActionContext | null>,
    signal: AbortSignal,
  ): McpToolContext => {
    const publicOrigin = resolvePublicOrigin(request, deps.config)
    const holderId = `home-widgets:${actor.actor.actorId}`
    return contexts.contextFor({ request, publicOrigin,
      codingSessions: createT3CodingSessionToolGateway({ prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        encryptionKeyRing: deps.encryptionKeyRing, publicOrigin }) }, actor, {
      holderId, scopes: READ_SCOPES,
      mail: contexts.mailFor(actor, false, async () => {
        const current = await readmit()
        return current ? { actorContext: current, inheritanceEnabled: false } : null
      }, signal, holderId),
    })
  }

  const ask = async (context: McpToolContext, source: Pick<HomeWidgetSource, 'tool' | 'arguments'>,
    clock: HomeWidgetClock): Promise<HomeWidgetAnswer> => {
    const found = tools.get(source.tool)
    if (!found) return { ok: false, error: 'changed', reason: `There is no read tool called ${source.tool}.` }
    const input = await z.object(found.tool.inputSchema).strict()
      .safeParseAsync(fillHomeWidgetArguments(source.arguments, clock))
    if (!input.success) {
      return { ok: false, error: 'changed', reason: input.error.issues
        .map(issue => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ') }
    }
    try {
      const refusal = refused(await teamToolRefusal(deps.prisma, context.actorContext, found.access))
      if (refusal) return { ok: false, ...refusal }
      const answer = await withinTime(found.tool.run(context, input.data as Record<string, unknown>))
      if (answer === 'late') return { ok: false, error: 'unavailable', reason: 'It took too long to answer.' }
      if (answer instanceof McpImageResult) {
        return { ok: false, error: 'changed', reason: 'It answers with a file, which a widget cannot show.' }
      }
      const problem = refused(answer)
      return problem ? { ok: false, ...problem } : { ok: true, answer }
    } catch (error) {
      if (error instanceof McpScopeError) return { ok: false, error: 'no_access', reason: error.message }
      captureApiFault(error, 'home-widgets', 'source_read_failed')
      return { ok: false, error: 'unavailable', reason: 'The read failed.' }
    }
  }

  const read = async (context: McpToolContext, stored: readonly HomeWidgetSource[],
    clock: HomeWidgetClock): Promise<{ content: HomeWidgetContent; problems: Record<string, string> }> => {
    const problems: Record<string, string> = {}
    // The paths may compare with the clock too, as in [?end > '{{now}}'].
    const sources = fillHomeWidgetArguments(stored, clock)
    const entries = await Promise.all(sources.map(async (source): Promise<[string, HomeWidgetSourceContent]> => {
      const answered = await ask(context, source, clock)
      if (!answered.ok) {
        problems[source.id] = answered.reason
        return [source.id, { error: answered.error }]
      }
      const kept = await keepHomeWidgetValues(source, answered.answer)
      if (kept.ok) return [source.id, kept.content]
      problems[source.id] = kept.reason
      return [source.id, { error: 'changed' }]
    }))
    return { content: { fetchedAt: clock.now.toISOString(), sources: Object.fromEntries(entries) }, problems }
  }

  return { ask, contextFor, read, tools }
}

export type HomeWidgetReader = ReturnType<typeof createHomeWidgetReader>
