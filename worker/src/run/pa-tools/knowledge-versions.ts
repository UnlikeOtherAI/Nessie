import {
  canReadKnowledgePageVersion,
  createNativeKnowledgeProvider,
  readableKnowledgePageVersions,
  type KnowledgePageVersionRecord,
} from '@nessie/knowledge'

import { toolPersonReader } from '../person-displays.js'
import { formatNessieResourceLink } from '../nessie-resource-link.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from './knowledge-basis.js'
import { ACCESS_DENIED_MESSAGE, openReadablePage } from './knowledge-page-gate.js'
import { canReadPageVersions } from './knowledge.js'

/**
 * `kb_page_versions`: the saved versions of one document, newest first — the
 * history a person opens beside the document, for an agent that was asked what
 * changed and when. It is how an agent finds the two `versionId`s that
 * `kb_page_diff` compares; before it, a run could load that tool and still
 * have no way to name a version.
 *
 * It lists through the same function as
 * `GET /api/knowledge-base/pages/:pageId/versions` (`readableKnowledgePageVersions`
 * in `@nessie/knowledge`), behind that route's two rules: the page is admitted
 * by its space or by a person-to-person share, and history is whole-page
 * metadata, so every retained version must be readable. A reader of the
 * published version alone is refused the list, as the route refuses them.
 *
 * What the page is (who shares it, which project it sits in) and each version
 * returned — its author, time and the change's name — are recorded in the run's
 * consumed-source sink before the list reaches the model.
 */

/** Versions per call, as many as the paired-agent `nessie_doc_versions` lists. */
const PAGE_SIZE = 50

const inputSummaryOf = (pageId: string, cursor: number): string =>
  cursor === Number.POSITIVE_INFINITY ? `pageId=${pageId}` : `pageId=${pageId} cursor=${cursor}`

/** The version number the previous call's `nextCursor` named; older ones come next. */
const cursorBefore = (cursor: unknown): number => {
  if (cursor === undefined || cursor === null || cursor === '') return Number.POSITIVE_INFINITY
  const text = String(cursor).trim()
  if (!/^[1-9]\d{0,9}$/u.test(text)) {
    throw new Error('cursor must be the nextCursor an earlier kb_page_versions call returned.')
  }
  return Number(text)
}

/** Who saved each version, by name where the directory gives one. */
const authorNames = async (
  context: BuiltinToolRuntimeContext, versions: readonly KnowledgePageVersionRecord[],
): Promise<ReadonlyMap<string, string | null>> => {
  const people = versions.filter((version) => version.authorType === 'user').map((version) => version.authorId)
  if (people.length === 0) return new Map()
  try {
    return await toolPersonReader(context)(people)
  } catch {
    // The names are a courtesy: an author is still identified by id.
    return new Map()
  }
}

const versionLine = (
  page: { latestVersion?: { id: string } | null; publishedVersionId: string | null },
  version: KnowledgePageVersionRecord,
  names: ReadonlyMap<string, string | null>,
  index: number,
): string => {
  const who = version.authorType === 'agent'
    ? `an agent (agentId=${version.authorId})`
    : names.get(version.authorId) ?? `a person (userId=${version.authorId})`
  const marks = [
    version.id === page.latestVersion?.id ? 'latest' : null,
    version.id === page.publishedVersionId ? 'published' : null,
  ].filter((mark): mark is string => mark !== null)
  return `${index + 1}. versionId=${version.id} versionNumber=${version.versionNumber} `
    + `saved ${version.createdAt} by ${who}`
    + (marks.length ? ` [${marks.join(', ')}]` : '')
    + (version.changeComment ? ` — ${version.changeComment}` : '')
}

export const runKbPageVersionsTool = async (
  context: BuiltinToolRuntimeContext,
  input: { pageId: string; cursor?: unknown },
): Promise<ToolExecutionResult> => {
  const pageId = input.pageId.trim()
  if (!pageId) throw new Error('pageId is required.')
  const before = cursorBefore(input.cursor)
  const inputSummary = inputSummaryOf(pageId, before)
  const answer = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary, outputPreview, toolName: 'kb_page_versions' })

  const readable = await openReadablePage(context, pageId, undefined, { allowPersonPageShare: true })
  if ('refused' in readable) return answer(readable.refused)
  const { page, space, disclosureViewer } = readable
  // History is whole-page metadata, as comments and labels are: a page with a
  // version this caller cannot read shows none of its versions.
  if (!(await canReadPageVersions(context, page, disclosureViewer))) return answer(ACCESS_DENIED_MESSAGE)

  const versions = await readableKnowledgePageVersions(
    createNativeKnowledgeProvider(context.prisma), String(context.channel.organizationId), pageId, disclosureViewer)
  const older = versions.filter((version) => version.versionNumber < before)
  const shown = older.slice(0, PAGE_SIZE)
  const nextCursor = older.length > PAGE_SIZE ? String(shown.at(-1)!.versionNumber) : null

  // Past every gate: record the page's home and exactly the versions returned,
  // before a line of the list reaches the model.
  recordKnowledgeSpaceRead(context, [space])
  for (const version of shown) recordKnowledgeVersionRead(context, version)

  if (shown.length === 0) {
    return answer(versions.length === 0
      ? 'This page has no saved versions yet.'
      : 'No versions remain before that cursor.')
  }
  const names = await authorNames(context, shown)
  const first = versions.indexOf(shown[0]!) + 1
  const lines = [
    `Title: ${formatNessieResourceLink({ kind: 'document', id: page.id, name: page.title, spaceId: page.spaceId })}`,
    `pageId=${page.id} spaceId=${page.spaceId} kind=${page.kind} status=${page.status}`,
    `publishedVersionId=${page.publishedVersionId ?? 'none'} latestVersionId=${page.latestVersion?.id ?? 'none'}`,
    `${versions.length} version${versions.length === 1 ? '' : 's'}, newest first. `
      + `Showing ${first}-${first + shown.length - 1} nextCursor=${nextCursor ?? 'none'}`,
    ...shown.map((version, index) => versionLine(page, version, names, index)),
    'Compare two with kb_page_diff(pageId, fromVersionId, toVersionId); read one with kb_page_read(pageId, versionId).',
    ...(nextCursor ? [`Older versions: call kb_page_versions again with cursor="${nextCursor}".`] : []),
  ]
  return answer(lines.join('\n'))
}
