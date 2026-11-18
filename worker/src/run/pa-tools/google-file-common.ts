import { GmailApiError, googleFileIdFrom, GoogleResponseTooLargeError, type FetchLike } from '@nessie/comms-google'
import type { GoogleCapabilityId } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { parseAttachmentTextRange } from './attachment-text.js'
import { readDocumentBytesAsText } from './document-bytes-text.js'
import { requestGoogleCapability, type loadGoogleCredential } from './google-access.js'

/**
 * What the Drive, Docs, Sheets and Slides tools share: reading a file
 * reference, turning Google's typed refusals into words a person can act on,
 * and returning long text one bounded range at a time.
 */

const PRODUCT: Record<'drive' | 'docs' | 'sheets' | 'slides', string> = {
  docs: 'Google Docs',
  drive: 'Google Drive',
  sheets: 'Google Sheets',
  slides: 'Google Slides',
}
export type GoogleFileProduct = keyof typeof PRODUCT

/** Dependencies a unit test replaces; production always uses the coordinator and the pinned transport. */
export type GoogleFileToolDependencies = {
  credentialFor?: typeof loadGoogleCredential
  fetchImpl?: FetchLike
}

/** A file id from the link or id the model passed on, or a correctable refusal. */
export const fileIdFrom = (reference: string, what: string): string => {
  const id = googleFileIdFrom(reference)
  if (!id) {
    throw new Error(`That is not a link to a ${what} or a Google file ID. Use the link the person gave, `
      + 'or an ID from google_drive_search.')
  }
  return id
}

/**
 * Google's typed refusals, in words. A token missing the scope (which the
 * stored grant said it had) raises the same permission card a missing grant
 * does; a disabled API is the deployment's to fix, not the person's. Prose
 * from Google never reaches the model.
 */
export const explainGoogleFileError = async (
  context: BuiltinToolRuntimeContext,
  input: { capabilityId: GoogleCapabilityId; ownerUserId: string; product: GoogleFileProduct },
  error: unknown,
): Promise<never> => {
  if (error instanceof GoogleResponseTooLargeError) {
    throw new Error(`That ${PRODUCT[input.product]} file is too large to read here. Read a smaller part of it.`)
  }
  if (!(error instanceof GmailApiError)) throw error
  if (error.scopeMissing) {
    throw new Error(await requestGoogleCapability(context, input.capabilityId, input.ownerUserId, 'grant'))
  }
  if (error.code === 'accessNotConfigured' || error.code === 'SERVICE_DISABLED') {
    throw new Error(`${PRODUCT[input.product]} is not switched on for this Nessie installation yet, so I cannot `
      + 'reach it. An administrator of this Nessie installation has to enable it.')
  }
  if (error.status === 404) {
    throw new Error('I cannot find that file, or this Google account cannot open it. Check the link, or ask the '
      + 'file’s owner to share it with this account.')
  }
  if (error.status === 403) {
    throw new Error('This Google account cannot do that with this file. Ask the file’s owner to share it with '
      + 'this account, with edit access for a change.')
  }
  if (error.status === 400) {
    throw new Error(`${PRODUCT[input.product]} refused that request. Check that the link is to a `
      + `${PRODUCT[input.product]} file and that any range or values are valid.`)
  }
  throw new Error(`${PRODUCT[input.product]} did not answer the request. Try again in a moment.`)
}

/** Run one provider call, converting Google's refusal into words. */
export const callGoogle = async <T>(
  context: BuiltinToolRuntimeContext,
  input: { capabilityId: GoogleCapabilityId; ownerUserId: string; product: GoogleFileProduct },
  call: () => Promise<T>,
): Promise<T> => {
  try {
    return await call()
  } catch (error) {
    return explainGoogleFileError(context, input, error)
  }
}

export type TextRangeInput = { offset?: unknown; limit?: unknown }

/**
 * Text a Docs or Slides read returned, one range at a time with the next
 * offset when there is more, through the one document reader
 * (`readDocumentBytesAsText`) `attachment_read` and the Drive read use.
 */
export const textLines = (context: BuiltinToolRuntimeContext, text: string, range: TextRangeInput): Promise<string[]> =>
  readDocumentBytesAsText(context, { bytes: Buffer.from(text), filename: 'text.txt', mime: 'text/plain' },
    parseAttachmentTextRange(range))
