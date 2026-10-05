import { sendXeroRequest, xeroAccountingUrl, type XeroOutcome, type XeroSession } from './xero-client.js'
import type { BillAttachInput } from './xero-inputs.js'
import { XERO_ATTACHMENT_MAX_BYTES } from './xero-request-policy.js'
import { amount, listOf, text } from './xero-responses.js'
import { failure, outcomeFailure, respond, type XeroToolContext, type XeroToolResult } from './xero-tool-results.js'
import { notADraftBill } from './xero-write-tools.js'

/**
 * `bill_attach`: one stored file onto one draft supplier bill. The bytes come
 * from the loader the worker supplies, for the person the run acts for, and
 * go to Xero and nowhere else — never into a model's context. A file already
 * attached under the same name and size is reported, not uploaded twice, so a
 * retried call attaches once.
 */

const MAX_NAME_LENGTH = 200
const EXTENSION = /\.[A-Za-z0-9]{1,8}$/

const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`

/** A plain file name Xero and the allow-list both accept, keeping the stored file's extension. */
export const attachmentFileName = (requested: string | undefined, stored: string): string => {
  const storedExtension = EXTENSION.exec(stored)?.[0] ?? ''
  let name = (requested ?? stored)
    .normalize('NFC')
    .replace(/[^A-Za-z0-9 ._()-]/g, '_')
    .replace(/_{2,}/g, '_')
    .trim()
    .replace(/^\.+/, '')
  if (!EXTENSION.test(name)) name = `${name}${storedExtension}`
  if (name.length > MAX_NAME_LENGTH) {
    const extension = EXTENSION.exec(name)?.[0] ?? ''
    name = `${name.slice(0, MAX_NAME_LENGTH - extension.length)}${extension}`
  }
  return name.replace(/^\.+/, '').length > 0 ? name : `attachment${storedExtension}`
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
    return respond(session, {
      attached: { billId: input.billId, attachmentId: text(existing.AttachmentID), fileName },
      note: 'This file was already attached to the bill; nothing was uploaded again.',
    })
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
  let outcome: XeroOutcome
  try {
    // PUT creates a file under a name the bill does not yet hold; the sender
    // reads the bill first and the allow-list refuses unless it is a draft.
    outcome = await sendXeroRequest(session, {
      method: 'PUT',
      url: xeroAccountingUrl(`/Invoices/${billId}/Attachments/${encodeURIComponent(fileName)}`),
      file: { bytes, contentType: mime },
    })
  } catch (error) {
    const refused = notADraftBill(error)
    if (refused) return refused
    throw error
  }
  if (outcome.kind !== 'ok') return outcomeFailure(outcome)
  const attachment = listOf(outcome.data, 'Attachments').find((candidate) => candidate.FileName === fileName)
  return respond(session, {
    attached: { billId, attachmentId: text(attachment?.AttachmentID), fileName, sizeBytes: bytes.byteLength },
    note: 'The bill is still a DRAFT: nothing was approved, sent or paid.',
  })
}
