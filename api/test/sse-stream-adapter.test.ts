import assert from 'node:assert/strict'
import test from 'node:test'
import type { FastifyReply } from 'fastify'

import { createSseEventStream } from '../src/routes/sse-stream.js'

test('SSE adapter owns headers, exact event framing, and response close', () => {
  const writes: string[] = []
  let status: number | undefined
  let headers: Record<string, string> | undefined
  let closed = false
  let noDelay = false
  const reply = {
    raw: {
      socket: { setNoDelay: (value: boolean) => { noDelay = value } },
      writeHead: (code: number, values: Record<string, string>) => {
        status = code
        headers = values
      },
      write: (chunk: string) => { writes.push(chunk) },
      end: () => { closed = true },
    },
  } as unknown as FastifyReply
  const stream = createSseEventStream(reply, { 'Access-Control-Allow-Origin': 'https://app.test' })

  stream.open()
  stream.write('text.delta', { text: 'hello' })
  stream.write('error', { code: 'MODEL_FAILED', message: 'Unavailable' })
  stream.write('done', { ok: false })
  stream.close()

  assert.equal(status, 200)
  assert.deepEqual(headers, {
    'Access-Control-Allow-Origin': 'https://app.test',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'Content-Type': 'text/event-stream',
    'X-Accel-Buffering': 'no',
  })
  assert.equal(noDelay, true)
  assert.deepEqual(writes, [
    'event: text.delta\ndata: {"text":"hello"}\n\n',
    'event: error\ndata: {"code":"MODEL_FAILED","message":"Unavailable"}\n\n',
    'event: done\ndata: {"ok":false}\n\n',
  ])
  assert.equal(closed, true)
})
