import { createHash } from 'node:crypto'
import { COMMS_CUSTOMER_IMPORT_LIMITS, type AuthorizedActionContext, type CommsCustomerImportCreate } from '@nessie/schemas'
import type { CustomerImportDeps } from './deps.js'
import { CustomerImportError } from './errors.js'
import { parseCustomerImportWorkbook, type CustomerImportWorkbook } from './parser.js'
import type { RemoteContactSource, RemoteSourceRef } from './remote.js'
import { readCustomerImportSource, type CustomerImportSourceDescriptor } from './source.js'
import type { CustomerImportRemote } from './staging.js'
import { extractPeopleFromText } from './text-people.js'

/** The one sheet a source that is not a file is staged as. */
export const REMOTE_SHEET = 'Contacts'

export type StagedImportSource = {
  source: CustomerImportSourceDescriptor
  workbook: CustomerImportWorkbook
  attachmentId: string | null
  attachmentFingerprint: string | null
  /** Set while another service still has pages to give. */
  remote: CustomerImportRemote | null
}

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')
const descriptor = (
  kind: CustomerImportSourceDescriptor['kind'], hash: string, label: string | null,
): CustomerImportSourceDescriptor => ({
  kind, filename: '', hash, pageId: null, versionId: null, savedAt: null, native: false, label,
})

/** A source's cell as the staged table keeps it: text within the cell limit, or nothing. */
export const remoteCell = (value: string | null): { value: string | null; tooLong: boolean } => {
  const text = value?.trim() ?? ''
  if (!text) return { value: null, tooLong: false }
  return text.length > COMMS_CUSTOMER_IMPORT_LIMITS.cellCharacters
    ? { value: null, tooLong: true } : { value: text, tooLong: false }
}

export const remoteSourceOf = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, teamId: string, ref: RemoteSourceRef,
): Promise<RemoteContactSource> => {
  if (!deps.remoteSourceFor) {
    throw new CustomerImportError(503, 'IMPORT_REMOTE_UNAVAILABLE', 'This source is unavailable on this server.')
  }
  return deps.remoteSourceFor(actor, teamId, ref)
}

/**
 * Every source becomes one table before anything else looks at it: a file is
 * parsed, pasted text is read by the model, and another service hands over
 * its headings now and its people a page at a time afterwards. Mapping,
 * validation, review and the writes never learn which it was.
 */
export const stageImportSource = async (
  deps: CustomerImportDeps, actor: AuthorizedActionContext, input: CommsCustomerImportCreate,
): Promise<StagedImportSource> => {
  const { source } = input
  if (source.kind === 'upload' || source.kind === 'document') {
    const read = await readCustomerImportSource(deps.source, actor, input)
    return {
      source: read.source, attachmentId: read.attachmentId, attachmentFingerprint: read.attachmentFingerprint,
      workbook: await parseCustomerImportWorkbook(read.bytes, read.source.filename), remote: null,
    }
  }
  if (source.kind === 'text') {
    return {
      source: descriptor('text', digest(source.text), null), attachmentId: null, attachmentFingerprint: null,
      workbook: await extractPeopleFromText({ model: deps.textModel, actor, teamId: input.teamId, text: source.text }),
      remote: null,
    }
  }
  const ref: RemoteSourceRef = source.kind === 'hubspot'
    ? { kind: 'hubspot', sessionId: null, target: source.listId }
    : source.kind === 'mailchimp'
      ? { kind: 'mailchimp', sessionId: source.sessionId, target: source.audienceId }
      : { kind: 'linkedin', sessionId: source.sessionId, target: null }
  const remote = await remoteSourceOf(deps, actor, input.teamId, ref)
  const opened = await remote.open()
  if (opened.headers.length === 0 || opened.headers.length !== opened.fields.length
    || opened.headers.length > COMMS_CUSTOMER_IMPORT_LIMITS.columns) {
    throw new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'The source did not describe its contacts.')
  }
  if (opened.cursor === '') throw new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'The source did not say where to begin.')
  if (opened.cursor === null) await remote.close()
  return {
    source: descriptor(ref.kind, digest(JSON.stringify(ref)), opened.label?.slice(0, 255) ?? null),
    attachmentId: null, attachmentFingerprint: null,
    workbook: [{
      name: REMOTE_SHEET, columns: opened.headers.length,
      rows: [{ ordinal: 1, values: opened.headers.map((header) => remoteCell(header).value), issues: [] }],
    }],
    remote: { ...ref, fields: opened.fields, cursor: opened.cursor },
  }
}
