import assert from 'node:assert/strict'
import { createServer, request as forward } from 'node:http'

const paths = new Map([
  ['/v1/chat/completions', 'POST'],
  ['/v1/embeddings', 'POST'],
  ['/v1/models', 'GET'],
])
const runHeader = 'x-nessie-fixture-run-id'
const maxRequestBytes = 4 * 1024 * 1024

function loopbackOrigin(value) {
  const result = new URL(value)
  assert.equal(result.protocol, 'http:')
  assert.equal(result.hostname, '127.0.0.1')
  assert.ok(result.port)
  assert.equal(result.origin, value)
  return result
}

async function readBoundedBody(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    assert.ok(length <= maxRequestBytes, 'Synthetic provider request exceeded the observation bound')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// Reconstruct the local mock resolver's provider messages from its actual HTTP input.
export function providerMessages(messages) {
  return messages.map(message => {
    const content = message.content ?? ''
    if (message.role === 'assistant') {
      return { content, role: 'assistant', toolCalls: (message.tool_calls ?? []).map((tool, index) =>
        ({ arguments: {}, toolCallId: 'wire-call-' + index, toolName: tool.function?.name ?? 'unknown' })) }
    }
    if (message.role === 'tool') return { content, role: 'tool', toolCallId: message.tool_call_id ?? 'unknown' }
    if (message.role === 'system') return { content, role: 'system' }
    return { content, role: 'user' }
  })
}

export async function openGoalProviderProxy(origin, record) {
  const endpoint = loopbackOrigin(origin)
  const admitted = new Map()
  let source
  let failure
  const server = createServer((request, response) => {
    void (async () => {
      const path = request.url
      assert.ok(request.socket.remoteAddress === '127.0.0.1' && paths.get(path) === request.method)
      assert.ok(source, 'Provider routing is held until the independent plan snapshot')
      const body = await readBoundedBody(request)
      const runId = request.headers[runHeader]
      if (runId !== undefined) {
        const lane = admitted.get(runId)
        assert.ok(lane && path === '/v1/chat/completions', 'Provider wire must name the held admitted run')
        const parsed = JSON.parse(body)
        assert.ok(Array.isArray(parsed.messages))
        const messages = providerMessages(parsed.messages)
        record({ runId, label: lane.label, ordinal: ++lane.ordinal, bytes: body, messages,
          main: Array.isArray(parsed.tools) && parsed.tools.length > 0 })
      }
      const headers = {
        ...(body.length ? { 'content-type': 'application/json', 'content-length': body.length } : {}),
        ...(runId ? { [runHeader]: runId } : {}),
      }
      await new Promise((resolve, reject) => {
        const upstream = forward(new URL(path, source), { method: request.method, headers }, result => {
          response.writeHead(result.statusCode ?? 502, {
            'content-type': result.headers['content-type'] ?? 'application/octet-stream',
          })
          result.on('error', reject)
          response.on('error', reject)
          response.on('finish', resolve)
          result.pipe(response)
        })
        upstream.setTimeout(30_000, () => upstream.destroy(new Error('Synthetic upstream timed out')))
        upstream.on('error', reject)
        upstream.end(body)
      })
    })().catch(error => {
      failure ??= error
      if (!response.headersSent) response.writeHead(502)
      response.end()
    })
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen({ host: endpoint.hostname, port: Number(endpoint.port) }, resolve)
  })
  endpoint.port = String(server.address().port)
  return {
    origin: endpoint.origin,
    route(value) {
      assert.equal(source, undefined)
      source = loopbackOrigin(value)
      assert.notEqual(source.origin, endpoint.origin)
    },
    permit(runId, label) {
      assert.ok(!admitted.has(runId))
      admitted.set(runId, { label, ordinal: 0 })
    },
    check() {
      if (failure) throw failure
    },
    close() {
      server.closeAllConnections()
      return new Promise(resolve => server.close(resolve))
    },
  }
}
