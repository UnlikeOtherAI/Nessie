import { Prisma } from '@prisma/client'
import { readPageHistory, PageHistoryError } from '@nessie/knowledge'
import { ACTIVITY_MAX_PAGE_SIZE, ACTIVITY_PAGE_SIZE } from '@nessie/schemas'
import { activityAgentPresenter } from '@nessie/team-admin'

import { toolPersonReader } from '../person-displays.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveEffectiveUserId, resolveRunTeamId } from './access.js'
import { activityEndText, activityNamesFor, documentActivityText } from './activity-text.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionBasis } from './knowledge-basis.js'
import { openReadablePage } from './knowledge-page-gate.js'

const BASIS_SELECT = {
  basisScopes: { select: { scopeId: true, scopeType: true } },
  disclosureSources: { select: { sourceAuthorUserId: true, sourceChannelId: true } },
} satisfies Prisma.KnowledgePageVersionSelect

const resolveLimit = (value: unknown): number => {
  const parsed = Number(value)
  return value === undefined || value === null || !Number.isFinite(parsed)
    ? ACTIVITY_PAGE_SIZE : Math.min(Math.max(Math.trunc(parsed), 1), ACTIVITY_MAX_PAGE_SIZE)
}

/**
 * `kb_page_activity`: what changed on a document and who changed it, newest
 * first (docs/standards/history-reads.md). It is the browser's Activity group
 * in words: `kb_page_read`'s own gate admits the page (`knowledge-page-gate`),
 * and `@nessie/knowledge` reads the versions and the change journal.
 *
 * What reaches the model is a version's existence — who saved it, when, what
 * they called it — so the sink gets the space and each listed version's own
 * basis, and no receipt of a body read: a gate that asks whether a run read a
 * version must keep hearing no.
 *
 * The last line is part of the answer. It says how far back the journal
 * answers, and when a history is withheld rather than empty.
 */
export const runKbPageActivityTool = async (
  context: BuiltinToolRuntimeContext,
  input: { pageId: string; before?: unknown; limit?: unknown },
): Promise<ToolExecutionResult> => {
  const pageId = input.pageId.trim()
  if (!pageId) throw new Error('pageId is required.')
  const before = typeof input.before === 'string' && input.before.trim() ? input.before.trim() : undefined
  const limit = resolveLimit(input.limit)
  const inputSummary = [`pageId=${pageId}`, `limit=${limit}`, ...(before ? [`before=${before}`] : [])].join(' ')
  const refused = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary, outputPreview, toolName: 'kb_page_activity' })

  const readable = await openReadablePage(context, pageId)
  if ('refused' in readable) return refused(readable.refused)
  // Past the gate, before anything of the page is read: its history is its space's material.
  recordKnowledgeSpaceRead(context, [readable.space])
  const personNames = toolPersonReader(context)
  const history = await readPageHistory(context.prisma, {
    page: readable.page,
    query: { limit, ...(before ? { before } : {}) },
    disclosureViewer: readable.disclosureViewer,
    presentAgents: activityAgentPresenter(context.prisma, {
      organizationId: readable.page.organizationId,
      teamId: resolveRunTeamId(context),
      viewerUserId: resolveEffectiveUserId(context),
      personNames,
    }),
  }).catch((error: unknown): never => {
    if (error instanceof PageHistoryError) throw new Error('That before cursor is not one kb_page_activity returned.')
    throw error
  })
  if (!history) return refused(`Knowledge page not found: ${pageId}`)

  // Each listed version is derived from what its author had read, so its own
  // basis is stamped too before the page is put into words for the model.
  const listed = history.entries.flatMap((entry) => entry.kind === 'version_saved' ? [entry.id.slice(1)] : [])
  const versions = listed.length ? await context.prisma.knowledgePageVersion.findMany({
    where: { id: { in: listed }, pageId: readable.page.id },
    select: BASIS_SELECT,
  }) : []
  for (const version of versions) recordKnowledgeVersionBasis(context, version)

  const names = await activityNamesFor(context, {
    organizationId: readable.page.organizationId,
    teamId: resolveRunTeamId(context),
    viewerUserId: resolveEffectiveUserId(context),
  }, history.entries.map((entry) => entry.actor), personNames)
  return {
    inputSummary,
    outputPreview: [
      `Activity on document ${readable.page.title} | pageId=${readable.page.id}, newest first `
        + `(${history.entries.length}).`,
      'It lists saved versions, and renames, moves, archiving, restoring and publishing. It holds no document text: '
        + 'read a version with kb_page_read.',
      ...history.entries.map((entry, index) =>
        `${index + 1}. ${entry.at} | ${documentActivityText(entry, names)}`),
      activityEndText(history, 'document'),
    ].join('\n'),
    toolName: 'kb_page_activity',
  }
}
