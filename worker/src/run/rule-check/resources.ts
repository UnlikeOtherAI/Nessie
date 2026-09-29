import { createHash } from 'node:crypto'

import { listTaskComments } from '@nessie/team-admin'
import { computeLineDiff, renderLineDiffHunks, textToLines, type RuleCheckResource } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { runAttachmentReadTool } from '../pa-tools/attachments.js'
import { recordKnowledgeSpaceRead, recordKnowledgeVersionRead } from '../pa-tools/knowledge-basis.js'
import {
  loadReadableVersion,
  openReadablePage,
  versionPlainText,
  type ReadablePage,
  type ReadableVersion,
} from '../pa-tools/knowledge-page-gate.js'
import { runSheetTool } from '../pa-tools/spreadsheet-tools.js'
import { ticketActorFor } from '../pa-tools/ticket-comments.js'
import { projectTicketFor, recordProjectRead } from '../pa-tools/ticket-context.js'
import { resolveTicketMember } from '../pa-tools/ticket-member.js'
import type { ReadResource, RuleCheckUnit } from './judge.js'

/**
 * The six resource kinds of `rule_check` (docs/standards/rule-checks.md →
 * "Resources"), each read through the gate its read tool uses and entered
 * into the consumed-source sink before a byte reaches Jev, then unitized
 * with locators: paragraphs, headed sections, hunks, a ticket's fields and
 * comments, rows. A resource the caller may not read is refused with the
 * read's own sentence and the check runs over the rest.
 */

const MAX_DIFF_CHARS = 12_000

export type RefusedResource = { kind: RuleCheckResource['kind']; id: string; reason: string }
export type ReadResources = { read: ReadResource[]; refused: RefusedResource[] }

const paragraphs = (text: string, prefix = 'paragraph'): RuleCheckUnit[] =>
  text.replace(/\r\n/g, '\n').split(/\n\s*\n/).map((block) => block.trim()).filter((block) => block.length > 0)
    .map((block, index) => ({ text: block, where: `${prefix} ${index + 1}` }))

/** Headed sections of Markdown, each headed by its heading; paragraphs before the first heading keep their number. */
const sections = (text: string): RuleCheckUnit[] => {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const units: RuleCheckUnit[] = []
  let heading: string | null = null
  let body: string[] = []
  const flush = (): void => {
    const content = body.join('\n').trim()
    if (heading === null) units.push(...paragraphs(content))
    else if (content.length > 0 || units.length === 0) units.push({ text: content ? `${heading}\n${content}` : heading, where: heading })
    body = []
  }
  for (const line of lines) {
    const match = /^#{1,6}\s+(.+?)\s*$/.exec(line)
    if (match) {
      flush()
      heading = match[1]!
      continue
    }
    body.push(line)
  }
  flush()
  return units
}

const hunks = (diff: string): RuleCheckUnit[] => {
  const units: RuleCheckUnit[] = []
  let current: { where: string; lines: string[] } | null = null
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) {
      if (current) units.push({ text: current.lines.join('\n'), where: current.where })
      current = { lines: [line], where: line.trim() }
      continue
    }
    if (current) current.lines.push(line)
  }
  if (current) units.push({ text: current.lines.join('\n'), where: current.where })
  return units.length > 0 ? units : paragraphs(diff, 'hunk')
}

const textId = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)

type PageVersionRead =
  | { refused: string }
  | { readable: ReadablePage; text: string; version: ReadableVersion }

const readPageVersion = async (
  context: BuiltinToolRuntimeContext,
  pageId: string,
  versionId?: string,
): Promise<PageVersionRead> => {
  const readable = await openReadablePage(context, pageId)
  if ('refused' in readable) return { refused: readable.refused }
  const selected = versionId || readable.page.publishedVersionId || readable.page.latestVersion?.id
  if (!selected) return { refused: 'This page has no readable version yet.' }
  const version = await loadReadableVersion(context, readable, selected)
  if ('refused' in version) return { refused: version.refused }
  recordKnowledgeSpaceRead(context, [readable.space])
  recordKnowledgeVersionRead(context, version)
  return { readable, text: await versionPlainText(context, version), version }
}

const readOne = async (
  context: BuiltinToolRuntimeContext,
  resource: RuleCheckResource,
): Promise<ReadResource | RefusedResource> => {
  switch (resource.kind) {
    case 'text':
      return { id: textId(resource.text), kind: 'text', label: resource.label ?? 'the text', units: paragraphs(resource.text) }
    case 'page': {
      const read = await readPageVersion(context, resource.pageId, resource.versionId)
      if ('refused' in read) return { id: resource.pageId, kind: 'page', reason: read.refused }
      return {
        id: `${resource.pageId}@${read.version.id}`,
        kind: 'page',
        label: `page “${read.readable.page.title}”`,
        units: sections(read.text),
      }
    }
    case 'page_diff': {
      const readable = await openReadablePage(context, resource.pageId)
      if ('refused' in readable) return { id: resource.pageId, kind: 'page_diff', reason: readable.refused }
      const from = await loadReadableVersion(context, readable, resource.fromVersionId)
      if ('refused' in from) return { id: resource.pageId, kind: 'page_diff', reason: from.refused }
      const to = await loadReadableVersion(context, readable, resource.toVersionId)
      if ('refused' in to) return { id: resource.pageId, kind: 'page_diff', reason: to.refused }
      recordKnowledgeSpaceRead(context, [readable.space])
      recordKnowledgeVersionRead(context, from)
      recordKnowledgeVersionRead(context, to)
      const [before, after] = await Promise.all([versionPlainText(context, from), versionPlainText(context, to)])
      const rendered = renderLineDiffHunks(
        computeLineDiff(textToLines(before), textToLines(after)), { maxChars: MAX_DIFF_CHARS },
      )
      return {
        id: `${resource.pageId}:${from.id}..${to.id}`,
        kind: 'page_diff',
        label: `the change to “${readable.page.title}”`,
        units: rendered.text === '' ? [{ text: 'No line changed between these two versions.', where: 'the change' }] : hunks(rendered.text),
      }
    }
    case 'ticket': {
      const member = await resolveTicketMember(context)
      const ticket = await projectTicketFor(context, member, resource.taskId)
      recordProjectRead(context, member, ticket.projectId!)
      const comments = await listTaskComments(
        context.prisma, ticketActorFor(context, member), { taskId: ticket.id, limit: 100 },
      )
      const units: RuleCheckUnit[] = [
        ...(ticket.title ? [{ text: ticket.title, where: 'title' }] : []),
        ...(ticket.purpose ? [{ text: ticket.purpose, where: 'purpose' }] : []),
        ...sections(ticket.detail ?? '').map((unit) => ({ ...unit, where: `detail: ${unit.where}` })),
        ...('error' in comments ? [] : comments.comments.map((comment, index) => ({ text: comment.body, where: `comment ${index + 1}` }))),
      ]
      return { id: resource.taskId, kind: 'ticket', label: `ticket “${ticket.title ?? resource.taskId}”`, units }
    }
    case 'attachment': {
      const read = await runAttachmentReadTool(context, { id: resource.attachmentId })
      const output = read.outputPreview
      const filename = /^filename=(.*)$/m.exec(output)?.[1] ?? resource.attachmentId
      const marker = '\ncontent:\n'
      const at = output.indexOf(marker)
      if (at < 0) return { id: resource.attachmentId, kind: 'attachment', reason: 'This attachment is not a text file.' }
      return {
        id: resource.attachmentId,
        kind: 'attachment',
        label: `attachment ${filename}`,
        units: paragraphs(output.slice(at + marker.length)),
      }
    }
    case 'spreadsheet': {
      const read = await runSheetTool(context, 'sheet_read_range', { pageId: resource.pageId, range: resource.range })
      const rows = read.outputPreview.split('\n').map((line) => line.trimEnd()).filter((line) => line.length > 0)
      return {
        id: `${resource.pageId}!${resource.range}`,
        kind: 'spreadsheet',
        label: `spreadsheet range ${resource.range}`,
        units: rows.map((row, index) => ({ text: row, where: `row ${index + 1}` })),
      }
    }
  }
}

const identityOf = (resource: RuleCheckResource): string => {
  switch (resource.kind) {
    case 'text': return textId(resource.text)
    case 'page': return resource.pageId
    case 'page_diff': return resource.pageId
    case 'ticket': return resource.taskId
    case 'attachment': return resource.attachmentId
    case 'spreadsheet': return `${resource.pageId}!${resource.range}`
  }
}

/** Every resource the caller may read, unitized; the rest refused with the read's own sentence. */
export const readResources = async (
  context: BuiltinToolRuntimeContext,
  resources: readonly RuleCheckResource[],
): Promise<ReadResources> => {
  const read: ReadResource[] = []
  const refused: RefusedResource[] = []
  for (const resource of resources) {
    try {
      const result = await readOne(context, resource)
      if ('reason' in result) refused.push(result)
      else if (result.units.length === 0) refused.push({ id: result.id, kind: result.kind, reason: 'It holds no text to check.' })
      else read.push(result)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      refused.push({ id: identityOf(resource), kind: resource.kind, reason })
    }
  }
  return { read, refused }
}
