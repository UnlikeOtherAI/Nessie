import { createHash } from 'node:crypto'
import type { Readable } from 'node:stream'

import JSZip from 'jszip'

import { isMarkdownAttachment } from '../markdown-projection.js'
import type { SpreadsheetServiceDeps } from '../spreadsheet/deps.js'
import { exportSpreadsheet } from '../spreadsheet/export.js'
import { SPREADSHEET_XLSX_MIME } from '../spreadsheet/snapshot.js'
import { parseDocumentHtml, type FidelityLossReason } from './document-model.js'
import { fidelityOfParsed, type DocumentFidelity } from './fidelity.js'

/**
 * What a page is on disk, byte for byte, and the digest that names it.
 *
 * Every rendition here is a pure function of the page's content, so the hash
 * the server advertises, the bytes it serves and the file the computer writes
 * agree on every replica and on every call — folder sync compares local files
 * against that hash to decide what changed, so a rendition that varied with
 * the clock would look like an edit made in Nessie.
 */
export type SyncRendition = {
  readonly bytes: Buffer
  /** Lower-case hex SHA-256 of `bytes`. */
  readonly sha256: string
  readonly byteLength: number
  readonly mime: string
  readonly extension: string
}

export type DocumentRendition = SyncRendition & {
  readonly markdown: string
  readonly fidelity: DocumentFidelity
  readonly lossReasons: readonly FidelityLossReason[]
}

export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

/** A rich-text page as its `.md` file: UTF-8, LF, no BOM; empty page → zero bytes. */
export const documentRendition = (html: string | null | undefined): DocumentRendition => {
  const { fidelity, markdown, reasons } = fidelityOfParsed(parseDocumentHtml(html ?? ''))
  const bytes = Buffer.from(markdown, 'utf8')
  return {
    bytes,
    byteLength: bytes.length,
    extension: 'md',
    fidelity,
    lossReasons: reasons,
    markdown,
    mime: 'text/markdown; charset=utf-8',
    sha256: sha256Hex(bytes),
  }
}

/** The DOS epoch: the earliest instant a zip entry can carry. */
const ZIP_ENTRY_DATE = new Date(Date.UTC(1980, 0, 1))

const w3cdtf = (instant: Date): string => instant.toISOString().replace(/\.\d{3}Z$/, 'Z')

/**
 * Rewrites the parts of an IronCalc xlsx that vary between two exports of the
 * same workbook, so identical content is identical bytes.
 *
 * Measured against `saveToXlsx`: the zip entry timestamps are the wall clock,
 * `docProps/core.xml`'s `dcterms:modified` is the wall clock, and each sheet's
 * `<selection>` plus the workbook's `activeTab` follow whatever cell a server
 * operation last selected — which a cached model on one replica and a
 * replayed one on another need not share. Everything else is a function of
 * the workbook. So entries are re-stored with the DOS epoch as their time,
 * `dcterms:modified` becomes the caller's `modifiedAt` (when that content was
 * written, not when it was exported), and the view opens at A1 of the first
 * sheet. The archive is re-deflated by JSZip's pure-JS deflate at a fixed
 * level, so the bytes do not depend on the host's zlib either.
 */
export const canonicalXlsx = async (bytes: Uint8Array, modifiedAt: Date): Promise<Buffer> => {
  const source = await JSZip.loadAsync(bytes)
  const target = new JSZip()
  for (const entry of Object.values(source.files)) {
    if (entry.dir) {
      target.file(entry.name, null, { createFolders: false, date: ZIP_ENTRY_DATE, dir: true })
      continue
    }
    let content: Buffer | string = await entry.async('nodebuffer')
    if (entry.name === 'docProps/core.xml') {
      content = content.toString('utf8')
        .replace(/(<dcterms:modified\b[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${w3cdtf(modifiedAt)}$2`)
    } else if (/^xl\/worksheets\/[^/]+\.xml$/.test(entry.name)) {
      content = content.toString('utf8')
        .replace(/<selection\b[^>]*\/>/g, '<selection activeCell="A1" sqref="A1"/>')
        .replace(/ tabSelected="[^"]*"/g, '')
    } else if (entry.name === 'xl/workbook.xml') {
      content = content.toString('utf8').replace(/ activeTab="\d+"/g, ' activeTab="0"')
    }
    target.file(entry.name, content, { binary: typeof content !== 'string', createFolders: false, date: ZIP_ENTRY_DATE })
  }
  return target.generateAsync({
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
    platform: 'DOS',
    type: 'nodebuffer',
  })
}

/**
 * A spreadsheet page as its `.xlsx` file: the head, or one stored version.
 *
 * `modifiedAt` is when the rendered content was written (the version's or the
 * head's last change) and goes into the file's properties; two calls for the
 * same content and the same `modifiedAt` give the same bytes.
 */
export const spreadsheetRendition = async (
  deps: SpreadsheetServiceDeps,
  input: { organizationId: string; pageId: string; versionId?: string; modifiedAt: Date },
): Promise<SyncRendition> => {
  const exported = await exportSpreadsheet(deps, {
    format: 'xlsx',
    organizationId: input.organizationId,
    pageId: input.pageId,
    ...(input.versionId ? { versionId: input.versionId } : {}),
  })
  const bytes = await canonicalXlsx(exported.bytes, input.modifiedAt)
  return { bytes, byteLength: bytes.length, extension: 'xlsx', mime: SPREADSHEET_XLSX_MIME, sha256: sha256Hex(bytes) }
}

/** A file page's metadata on disk. Its bytes are the attachment's, untouched. */
export type FileRenditionMetadata = {
  readonly extension: string | null
  readonly mime: string
  readonly byteLength: number
  /**
   * SHA-256 of the bytes when Nessie already holds it: `sourceContentHash`,
   * which is set for Markdown attachments only. Null otherwise — the digest
   * must then be taken from the stored bytes (`digestStream`).
   */
  readonly sha256: string | null
  readonly markdown: boolean
}

export const fileRenditionMetadata = (input: {
  attachment: { filename: string; mime: string; sizeBytes: bigint | number }
  sourceContentHash: string | null
}): FileRenditionMetadata => {
  const dot = input.attachment.filename.lastIndexOf('.')
  const extension = dot > 0 && dot < input.attachment.filename.length - 1
    ? input.attachment.filename.slice(dot + 1).toLowerCase()
    : null
  const markdown = isMarkdownAttachment(input.attachment)
  return {
    byteLength: Number(input.attachment.sizeBytes),
    extension,
    markdown,
    mime: input.attachment.mime,
    sha256: markdown ? input.sourceContentHash : null,
  }
}

/** SHA-256 and length of a byte stream, read once without buffering it whole. */
export const digestStream = async (stream: Readable): Promise<{ sha256: string; byteLength: number }> => {
  const hash = createHash('sha256')
  let byteLength = 0
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    hash.update(bytes)
    byteLength += bytes.length
  }
  return { byteLength, sha256: hash.digest('hex') }
}
