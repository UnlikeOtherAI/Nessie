import type { PrismaClient } from '@prisma/client'
import { htmlToText, sanitizeComposedEmailHtml } from '@nessie/agent-mail'
import type { SignatureInlineImage } from '@nessie/schemas'

import { resolveMailboxSendSignature } from './email-signature.js'

/** HTML a person formatted, as the two parts an email carries. */
export const richMailBody = (html: string): { html: string; text: string } => {
  const clean = sanitizeComposedEmailHtml(html)
  return { html: clean, text: htmlToText(clean) }
}

const escapeHtml = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

/**
 * The company signature under a rich body. `signOutgoingMail` reads its body as
 * Markdown or plain text, either of which would show the person's own tags.
 */
export const signRichMail = async (
  db: PrismaClient,
  input: Parameters<typeof resolveMailboxSendSignature>[1] & {
    body: string
    /** False where the transport cannot carry the signature's own pictures. */
    inlinePictures: boolean
  },
): Promise<{ html: string; text: string; inlineImages?: SignatureInlineImage[] }> => {
  const body = richMailBody(input.body)
  const signature = await resolveMailboxSendSignature(db, input)
  if (!signature) return body
  const useHtml = input.inlinePictures || signature.inlineImages.length === 0
  const signatureHtml = useHtml ? signature.html : escapeHtml(signature.text).replace(/\r?\n/g, '<br>\n')
  return {
    html: `${body.html}\n<br>\n<div class="nessie-email-signature">${signatureHtml}</div>`,
    text: `${body.text.replace(/\s+$/, '')}\n\n-- \n${signature.text}`,
    ...(useHtml && signature.inlineImages.length ? { inlineImages: signature.inlineImages } : {}),
  }
}
