import { z } from 'zod'
import type { InstalledChatgptServer } from './chatgpt-installed-server.js'

const delta = z.object({ runId: z.string(), content: z.string() })

/** Captures real authenticated SSE privately; only hashes/counts are exposed by the driver. */
export const collectInstalledThreadStream = async (server: InstalledChatgptServer, threadId: string) => {
  const controller = new AbortController(), body = await server.ownerStream(threadId, controller.signal)
  const output = new Map<string, string>()
  let failure = false
  const completion = (async () => {
    const reader = body.getReader(), decoder = new TextDecoder()
    let buffer = '', totalBytes = 0
    try {
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) break
        totalBytes += chunk.value.byteLength
        if (totalBytes > 4 * 1024 * 1024) throw new Error('Installed SSE fixture capacity exceeded')
        buffer += decoder.decode(chunk.value, { stream: true })
        let end: number
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, end).replace(/\r/g, '')
          buffer = buffer.slice(end + 2)
          const event = frame.split('\n').find(line => line.startsWith('event: '))?.slice(7)
          if (event !== 'stream.delta') continue
          const json = frame.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6)).join('\n')
          const parsed = delta.parse(JSON.parse(json))
          output.set(parsed.runId, (output.get(parsed.runId) ?? '') + parsed.content)
        }
      }
    } catch { if (!controller.signal.aborted) failure = true }
    finally { reader.releaseLock() }
  })()
  return { output,
    assertHealthy: () => { if (failure) throw new Error('Installed SSE evidence failed') },
    close: async () => { controller.abort(); await completion },
  }
}
export type InstalledThreadStream = Awaited<ReturnType<typeof collectInstalledThreadStream>>
