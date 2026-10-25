import type { Readable } from 'node:stream'

// Retain at most maxBytes and drain an oversized stream before refusing it.
// Destroying a multipart file stream strands the parser before its boundary;
// the browser then waits forever for a refusal while its upload stops mid-file.
// Callers use this only where full bytes are unavoidable (zip inspection and
// the upload cap); canonical Markdown projection reads through @nessie/knowledge.
export const readStreamCapped = async (
  stream: Readable,
  maxBytes: number,
): Promise<Buffer | null> => {
  const chunks: Buffer[] = []
  let total = 0
  let exceeded = false
  for await (const chunk of stream) {
    if (exceeded) continue
    const buf = chunk as Buffer
    total += buf.length
    if (total > maxBytes) {
      exceeded = true
      chunks.length = 0
      continue
    }
    chunks.push(buf)
  }
  return exceeded ? null : Buffer.concat(chunks)
}
