import { createHash, randomUUID } from 'node:crypto'
import { subscribe } from 'node:diagnostics_channel'
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { getK08CallSite } from './k08-native-call-site.mjs'
import { installK08CallSite } from './k08-native-worker-hook.mjs'

installK08CallSite()
const root = process.env.K08_RECEIPT_ROOT
const activeFile = join(root, 'r23-active.json')
const packets = new WeakMap()
const memoryHeading = /^(?:Relevant long-term memories:|Procedures that may apply:|How the person asking wants to be treated:|The person asking told you how they want to be answered\.|Learned memories:)/u
const write = row => appendFileSync(join(root, 'r23-wire.ndjson'), JSON.stringify({ at: Date.now(), ...row }) + '\n')

subscribe('undici:request:create', ({ request }) => {
  if (String(request.origin) !== 'http://127.0.0.1:18080' || request.path !== '/v1/chat/completions'
    || !existsSync(activeFile)) return
  const active = JSON.parse(readFileSync(activeFile, 'utf8'))
  const site = getK08CallSite()
  const matched = site?.channelId === active.roomId && site?.threadId === active.threadId
  const row = { key: active.key, call: randomUUID(), runId: matched ? site.runId : null, role: matched ? site.role : null }
  packets.set(request, { row, capture: matched, chunks: [], length: 0 })
  write({ ...row, phase: 'start' })
})
subscribe('undici:request:bodyChunkSent', ({ request, chunk }) => {
  const packet = packets.get(request)
  if (!packet?.capture) return
  packet.length += chunk.byteLength
  if (packet.length > 2 * 1024 * 1024) { packet.capture = false; packet.chunks = []; return }
  packet.chunks.push(Buffer.from(chunk))
})
subscribe('undici:request:bodySent', ({ request }) => {
  const packet = packets.get(request)
  if (!packet?.capture) return
  try {
    const body = JSON.parse(Buffer.concat(packet.chunks).toString('utf8'))
    const memories = body.messages.filter(m => m.role === 'user' && typeof m.content === 'string' && memoryHeading.test(m.content))
      .map(m => m.content)
    const tools = body.messages.filter(m => m.role === 'tool' && typeof m.content === 'string')
    const toolIds = tools.flatMap(m => Array.from(m.content.matchAll(/(?:\[memoryId=|"id":")([a-f\d-]{36})/gu), hit => hit[1]))
    const searchBodyLines = []
    for (const tool of tools) {
      const lines = tool.content.split('\n')
      for (let i = 0; i < lines.length - 1; i++) {
        const entry = /^\d+\. \[memoryId=([\da-f-]{36}); [^\]]*; view=body(?:; [^\]]+)?\]$/u.exec(lines[i])
        if (entry) searchBodyLines.push({ id: entry[1], sha256: createHash('sha256').update(lines[i + 1]).digest('hex') })
      }
    }
    write({ ...packet.row, phase: 'body', model: body.model, memories, toolIds, searchBodyLines })
  } catch { write({ ...packet.row, phase: 'unreadable' }) }
  finally { packet.chunks = [] }
})
subscribe('undici:request:headers', ({ request, response }) => {
  const packet = packets.get(request)
  if (packet) write({ ...packet.row, phase: 'response', status: response.statusCode })
})
subscribe('undici:request:error', ({ request }) => {
  const packet = packets.get(request)
  if (packet) write({ ...packet.row, phase: 'error' })
})
