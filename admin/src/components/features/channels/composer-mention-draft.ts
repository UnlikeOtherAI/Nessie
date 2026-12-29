import { z } from 'zod'
import type { MentionRange } from '../../../lib/markdown-editor'
import type { MentionInputHandle } from '../../shared/MentionInput'

const storedMention = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
  id: z.string().uuid(),
  principalUserId: z.string().uuid().optional(),
  text: z.string().min(2),
  type: z.enum(['agent', 'user', 'channel']),
})

/** Saved tags can identify a person or agent only at their original, non-overlapping spans. */
export const reviveDraftMentions = (text: string, stored: unknown): { mentionRanges?: MentionRange[] } => {
  if (!Array.isArray(stored)) return {}
  const mentionRanges: MentionRange[] = []
  let cursor = 0
  for (const value of stored) {
    const parsed = storedMention.safeParse(value)
    if (!parsed.success) continue
    const range = parsed.data
    if (range.start < cursor || range.end > text.length || text.slice(range.start, range.end) !== range.text
      || !range.text.startsWith(range.type === 'channel' ? '#' : '@')
      || (range.principalUserId && range.type !== 'agent')) continue
    mentionRanges.push(range)
    cursor = range.end
  }
  return mentionRanges.length ? { mentionRanges } : {}
}

/** Enter trims the text. Shortening a long message also removes its tail, possibly through a tag. */
export const draftText = (text: string, editor: Pick<MentionInputHandle, 'getText' | 'getMentionRanges'> | null) => {
  const ranges = editor?.getMentionRanges() ?? []
  const original = ranges.length ? editor?.getText() ?? '' : ''
  const offset = original.startsWith(text) ? 0 : original.length - original.trimStart().length
  const mentionRanges = original.startsWith(text, offset) ? ranges.flatMap(range => {
    const start = range.start - offset
    const end = range.end - offset
    return start >= 0 && end <= text.length && text.slice(start, end) === range.text
      ? [{ ...range, start, end }] : []
  }) : []
  return { text, mentionRanges: mentionRanges.length ? mentionRanges : undefined }
}
