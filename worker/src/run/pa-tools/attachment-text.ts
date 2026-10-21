import type { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { z } from 'zod'

const textRangeSchema = z.object({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.number().int().positive().max(12_000).default(8_000),
})

export type AttachmentTextRange = { offset?: unknown; limit?: unknown }

export const parseAttachmentTextRange = (input: AttachmentTextRange): z.output<typeof textRangeSchema> =>
  textRangeSchema.parse(input)

/** UTF-8 is decoded across chunks; offsets count Unicode code points, never bytes or half a surrogate. */
export const readAttachmentText = async (
  stream: Readable,
  range: z.output<typeof textRangeSchema>,
): Promise<{ lines: string[]; downloadedBytes: number }> => {
  const decoder = new StringDecoder('utf8')
  let downloadedBytes = 0
  let position = 0
  const characters: string[] = []
  let hasMore = false
  const take = (text: string): void => {
    for (const character of text) {
      if (position < range.offset) {
        position += 1
        continue
      }
      if (characters.length === range.limit) {
        hasMore = true
        return
      }
      characters.push(character)
      position += 1
    }
  }
  try {
    for await (const chunk of stream) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      downloadedBytes += bytes.byteLength
      take(decoder.write(bytes))
      if (hasMore) break
    }
    if (!hasMore) take(decoder.end())
  } finally {
    // Returning a range must release the underlying local or remote object stream.
    stream.destroy()
  }
  const nextOffset = range.offset + characters.length
  const header = range.offset === 0 && !hasMore
    ? 'content:'
    : `content (offset=${range.offset}, characters=${characters.length}, `
      + (hasMore ? `more available; continue with offset=${nextOffset}` : 'end of file') + '):'
  return { downloadedBytes, lines: [header, characters.join('')] }
}
