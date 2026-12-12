/** Read only the displayed prefix, then release the remaining download. */
export const readTextPreview = async (
  response: Response,
  maxBytes: number,
): Promise<{ text: string; truncated: boolean }> => {
  if (!response.ok) throw new Error(String(response.status))
  if (!response.body) return { text: '', truncated: false }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remaining = maxBytes
  let text = ''
  let finished = false
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) {
        finished = true
        return { text: text + decoder.decode(), truncated: false }
      }
      const bytes = chunk.value.subarray(0, remaining)
      text += decoder.decode(bytes, { stream: true })
      remaining -= bytes.byteLength
      if (chunk.value.byteLength > bytes.byteLength) {
        // Do not flush an incomplete UTF-8 character cut by the byte limit.
        return { text, truncated: true }
      }
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
