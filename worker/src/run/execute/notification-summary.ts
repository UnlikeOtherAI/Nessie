import { markdownToPlainText } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'

const TAG = '<notification_summary>'
const OPEN = `\n${TAG}`
const CLOSE = '</notification_summary>'
const MAX_SUMMARY_LENGTH = 140
const words = new Intl.Segmenter(undefined, { granularity: 'word' })
const LEADING_SECTION_TAG_REGEX = /^\s*\[[A-Za-z][A-Za-z\s/-]{0,24}\]\s*/

export const stripLeadingSectionTag = (text: string): string => text.replace(LEADING_SECTION_TAG_REGEX, '')

export const NOTIFICATION_SUMMARY_INSTRUCTION = 'Write the reply as usual. If the final reply exceeds 20 words, append '
  + 'one separate line in the form <notification_summary>one sentence</notification_summary>. Use the reply’s language '
  + 'and at most 140 characters of plain text. Include only the main result or next action stated in your reply. '
  + 'Omit this field for tool calls and replies of 20 words or fewer.'

const exceedsTwentyWords = (reply: string): boolean => {
  let count = 0
  for (const word of words.segment(markdownToPlainText(stripLeadingSectionTag(reply)))) {
    if (word.isWordLike && ++count > 20) return true
  }
  return false
}

const partialOpeningLength = (text: string): number => {
  for (let length = Math.min(text.length, OPEN.length - 1); length > 0; length--) {
    if (text.endsWith(OPEN.slice(0, length))) return length
  }
  return 0
}

export const readNotificationSummary = (output: string): { outputText: string; notificationSummary?: string } => {
  if (output.startsWith(TAG) || (output.length > 1 && TAG.startsWith(output))) return { outputText: '' }
  const start = output.indexOf(OPEN)
  if (start < 0) {
    const partial = partialOpeningLength(output)
    return { outputText: partial > 1 ? output.slice(0, -partial).trimEnd() : output }
  }
  const outputText = output.slice(0, start).trimEnd()
  const field = output.slice(start + OPEN.length).trimEnd()
  if (!field.endsWith(CLOSE) || /[\r\n\u2028\u2029]/u.test(field) || !exceedsTwentyWords(outputText)) {
    return { outputText }
  }
  const plainText = markdownToPlainText(field.slice(0, -CLOSE.length)).replace(/\s+/gu, ' ')
  const redacted = redactDetectedSecrets(plainText)
  const notificationSummary = Array.from(redacted).slice(0, MAX_SUMMARY_LENGTH).join('').trim()
  return notificationSummary ? { outputText, notificationSummary } : { outputText }
}

/** Streaming holds only a possible prefix of the private response field. */
export const createNotificationSummaryFilter = () => {
  let pending = ''
  let found = false
  let atStart = true
  return {
    push: (chunk: string): string => {
      if (found) return ''
      pending += chunk
      if (atStart) {
        if (TAG.startsWith(pending)) return ''
        found = pending.startsWith(TAG)
        atStart = false
        if (found) { pending = ''; return '' }
      }
      const start = pending.indexOf(OPEN)
      found = start >= 0
      const end = found ? start : pending.length - partialOpeningLength(pending)
      const text = pending.slice(0, end)
      pending = found ? '' : pending.slice(end)
      return text
    },
    flush: (): string => pending.length === 1 ? pending : '',
  }
}
