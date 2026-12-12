import { appendFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'

const directory = process.env.NESSIE_PRIVATE_MATRIX_OBSERVER_DIR
if (!directory || process.env.NESSIE_CHAT_BULK_OBSERVER !== '1' ||
    process.env.NESSIE_PRIVATE_BULK_REQUIRE_OBSERVER !== '1' ||
    globalThis[Symbol.for('nessie.test.loopbackOnly')] !== true) {
  throw new Error('Chat start observation requires the inherited loopback guard and independent directory')
}

export function recordPhysicalStart(event) {
  const { sequence, threadId, ts, data } = event
  appendFileSync(join(directory, 'chat-physical-starts.ndjson'), JSON.stringify({
    schema: 'nessie.chat-physical-start.v1', event: event.event, sequence, threadId, storedAt: ts,
    observedAt: new Date().toISOString(), runId: data.runId, agentId: data.agentId,
    payloadThreadId: data.threadId, rootMessageId: data.rootMessageId ?? null,
  }) + '\n', { mode: 0o600 })
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    const actual = nextResolve(specifier, context)
    if (specifier !== '@nessie/runtime' || !actual.url.startsWith('file:') ||
        !context.parentURL?.endsWith('/worker/test-harness/pipeline.ts')) return actual
    const moduleUrl = JSON.stringify(actual.url)
    const source = `
      export * from ${moduleUrl}
      import { PgRealtimeTransport as Original } from ${moduleUrl}
      import { recordPhysicalStart } from ${JSON.stringify(import.meta.url)}
      export class PgRealtimeTransport extends Original {
        async publishSse(threadId, name, data, options) {
          const event = await super.publishSse(threadId, name, data, options)
          if (name === 'stream.start') recordPhysicalStart(event)
          return event
        }
      }
    `
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
  },
})
