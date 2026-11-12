import { sendXeroRequest, xeroAccountingUrl, type XeroSession } from './xero-client.js'
import type { BillAttachInput } from './xero-inputs.js'
import { XERO_ATTACHMENT_MAX_BYTES } from './xero-request-policy.js'
import { amount, listOf, text } from './xero-responses.js'
import { failure, outcomeFailure, respond, type XeroToolContext, type XeroToolResult } from './xero-tool-results.js'

/**
 * `bill_attach`: one stored file onto one supplier bill. The bytes come
 * from the loader the worker supplies, for the person the run acts for, and
 * go to Xero and nowhere else — never into a model's context. A file already
 * attached with the same name and bytes is reported, not uploaded twice, so a
 * retried call attaches once.
 */

const MAX_NAME_LENGTH = 200
const EXTENSION = /\.[A-Za-z0-9]{1,8}$/

const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`

/** A plain file name Xero accepts, keeping the stored file's extension. */
export const attachmentFileName = (requested: string | undefined, stored: string): string => {
  const storedExtension = EXTENSION.exec(stored)?.[0] ?? ''
  const base = (requested ?? stored)
    .normalize('NFC')
    .replace(/[^A-Za-z0-9 ._()-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^[\s.]+|\s+$/g, '')
  let name = base.length > 0 ? base : 'attachment'
  if (!EXTENSION.test(name)) name = `${name}${storedExtension}`
  if (name.length > MAX_NAME_LENGTH) {
    const extension = EXTENSION.exec(name)?.[0] ?? ''
    name = `${name.slice(0, MAX_NAME_LENGTH - extension.length)}${extension}`
  }
  return name
}

const refusedFile = (reason: 'not_found' | 'too_large' | 'unreadable', sizeBytes?: number): XeroToolResult => {
  if (reason === 'too_large') {
    const size = sizeBytes === undefined ? 'larger than' : `${megabytes(sizeBytes)}, over`
    return failure(`That file is ${size} the ${megabytes(XERO_ATTACHMENT_MAX_BYTES)} Xero accepts in one upload, `
      + 'so it was not attached.')
  }
  if (reason === 'unreadable') return failure('That stored file could not be read, so nothing was attached.')
  return failure('There is no stored file with that id that this conversation\'s person may read.')
}

export const billAttach = async (input: BillAttachInput, context: XeroToolContext): Promise<XeroToolResult> => {
  if (!context.loadAttachment) return failure('Stored files cannot be attached from here.')
  const loaded = await context.loadAttachment(input.attachmentId, { maxBytes: XERO_ATTACHMENT_MAX_BYTES })
  if (loaded.kind === 'refused') return refusedFile(loaded.reason, loaded.sizeBytes)
  const { file } = loaded
  if (file.bytes.byteLength === 0) return refusedFile('unreadable')
  if (file.bytes.byteLength > XERO_ATTACHMENT_MAX_BYTES) return refusedFile('too_large', file.bytes.byteLength)

  const { session } = context
  const fileName = attachmentFileName(input.fileName, file.fileName)
  const listed = await sendXeroRequest(session, {
    method: 'GET',
    url: xeroAccountingUrl(`/Invoices/${input.billId}/Attachments`),
  })
  if (listed.kind !== 'ok') return outcomeFailure(listed)
  const existing = listOf(listed.data, 'Attachments').find((attachment) => attachment.FileName === fileName)
  if (existing && amount(existing.ContentLength) === file.bytes.byteLength) {
    const remote = await sendXeroRequest(session, {
      method: 'GET', attachmentBytes: true,
      url: xeroAccountingUrl(`/Invoices/${input.billId}/Attachments/${encodeURIComponent(fileName)}`),
    })
    if (remote.kind === 'ok' && remote.data instanceof Uint8Array
      && Buffer.from(file.bytes).equals(remote.data)) {
      return respond(session, {
        attached: { billId: input.billId, attachmentId: text(existing.AttachmentID), fileName },
        note: 'This file was already attached to the bill; nothing was uploaded again.',
      })
    }
  }
  if (existing) {
    return failure(`The bill already has a different file named ${fileName}. Give fileName to attach this one `
      + 'under another name.')
  }
  return upload(session, input.billId, fileName, file.bytes, file.mime)
}

const upload = async (
  session: XeroSession,
  billId: string,
  fileName: string,
  bytes: Uint8Array,
  mime: string,
): Promise<XeroToolResult> => {
  // PUT creates a file under a name the bill does not yet hold.
  const outcome = await sendXeroRequest(session, {
    method: 'PUT',
    url: xeroAccountingUrl(`/Invoices/${billId}/Attachments/${encodeURIComponent(fileName)}`),
    file: { bytes, contentType: mime },
  })
  if (outcome.kind !== 'ok') return outcomeFailure(outcome)
  const attachment = listOf(outcome.data, 'Attachments').find((candidate) => candidate.FileName === fileName)
  return respond(session, {
    attached: { billId, attachmentId: text(attachment?.AttachmentID), fileName, sizeBytes: bytes.byteLength },
    note: 'The file was attached. This operation did not change the bill status or make a payment.',
  })
}
