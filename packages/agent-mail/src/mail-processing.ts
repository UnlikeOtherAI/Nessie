import { agentMailSourceHash } from '@nessie/runtime'
import { verdictsBlockAutonomy, type ReceiptVerdicts } from './classification.js'

export const EMAIL_EXTRACTION_VERSION = 'quoted-tail-v1'
export const normalizeSender = (address: string): string => address.trim().toLowerCase()

/** Trust requires authenticated RFC5322 From alignment, not merely an envelope SPF pass. */
export const authenticatedSender = (verdicts: ReceiptVerdicts): boolean =>
  verdicts.dmarc?.toLowerCase() === 'pass'
  && !verdictsBlockAutonomy({ ...verdicts, spam: null })

export const inboundSpamReason = (verdicts: ReceiptVerdicts, trusted: boolean): string | null => {
  if (verdictsBlockAutonomy({ virus: verdicts.virus })) return 'malware'
  if (verdictsBlockAutonomy({ spf: verdicts.spf, dkim: verdicts.dkim, dmarc: verdicts.dmarc })) {
    return 'authentication_failed'
  }
  if (verdictsBlockAutonomy({ spam: verdicts.spam }) && !(trusted && authenticatedSender(verdicts))) {
    return 'provider_spam'
  }
  return null
}

/** Only remove a trailing quoted history proven to repeat this conversation's stored text.
 * Inline replies and unique quoted excerpts stay intact. Ambiguity retains the original.
 * RFC3676's exact signature delimiter is structural, independent of natural language.
 */
export const extractNewEmailText = (body: string, earlierBodies: string[]): string => {
  const original = body.replace(/\r\n?/g, '\n').trim()
  const lines = original.split('\n')
  const priorLines = new Set(earlierBodies.flatMap((text) => text.split(/\r?\n/).map((line) => line.trim())))
  let end = lines.length
  let removed = false
  while (end > 0) {
    const line = lines[end - 1] ?? ''
    if (!line.trim()) { end--; continue }
    const quoted = line.match(/^\s*>+\s?(.*)$/)
    if (!quoted || !priorLines.has((quoted[1] ?? '').trim())) break
    removed = true
    end--
  }
  const prefix = lines.slice(0, end).join('\n').trim()
  // A citation can intentionally quote earlier words. Without a structural signature boundary,
  // retain that ambiguous quotation rather than infer whether it is meaningful new content.
  let text = removed && prefix.includes('\n-- \n') ? prefix : original
  const signature = text.indexOf('\n-- \n')
  if (signature > 0) text = text.slice(0, signature).trim()
  return text || original
}

export const emailSourceHash = agentMailSourceHash

/** Platform-created oversize marker binds the generated RFC id to its exact SES receipt and mailbox. */
export const isOversizeEmailStub = (message: {
  mailboxId: string; receiptId: string | null; rfcMessageId: string;
}): boolean => {
  const suffix = `:${message.mailboxId}`
  const receipt = message.receiptId
  return Boolean(receipt?.endsWith(suffix)
    && message.rfcMessageId === `oversize-${receipt.slice(0, -suffix.length)}@invalid`)
}
