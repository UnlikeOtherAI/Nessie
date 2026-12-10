import assert from 'node:assert/strict'
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Server } from 'node:http'
import { Session } from 'node:inspector'
import { Socket } from 'node:net'
import { join } from 'node:path'
import { mock } from 'node:test'
const require = createRequire(import.meta.url)
const apiRequire = createRequire(new URL('../../../api/package.json', import.meta.url))
const inject = createRequire(apiRequire.resolve('fastify'))('light-my-request')
const undici = createRequire(require.resolve('@nessie/runtime'))('undici')

// The script server's existing HTTP handler runs in memory. Even an SDK using
// its own transport can open only the explicitly selected PostgreSQL socket.
export async function startScriptedTransport(startMockModel, record, database) {
  const connect = Socket.prototype.connect
  const socketGuard = mock.method(Socket.prototype, 'connect', function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0]
    const options = typeof first === 'object' ? first : { port: first, host: args[1] }
    assert.ok(options?.host === database.hostname && +options.port === +database.port,
      'P6 refused a socket outside the fixture database')
    return connect.apply(this, args)
  })
  let handler
  const listen = mock.method(Server.prototype, 'listen', function (port, host, ready) {
    assert.equal(host, '127.0.0.1')
    assert.equal(port, 0)
    handler = this.listeners('request')[0]
    this.address = () => ({ port: 1 })
    this.close = callback => callback()
    ready()
    return this
  })
  let model
  try { model = await startMockModel() } finally { listen.mock.restore() }
  const origin = new URL(model.url).origin
  const respond = async (input, init) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    assert.equal(url.origin, origin, 'P6 refused a request outside its scripted responder')
    assert.equal(req.method, 'POST')
    assert.ok(['/v1/chat/completions', '/v1/embeddings'].includes(url.pathname))
    const payload = await req.text()
    const response = await inject(handler, { method: 'POST', url: url.pathname,
      headers: { 'content-type': 'application/json' }, payload })
    record('scripted-dispatch', { path: url.pathname, status: response.statusCode,
      lane: JSON.parse(payload).tools?.length ? 'main' : 'utility' })
    return new Response(response.rawPayload, { status: response.statusCode, headers: response.headers })
  }
  const fetchGuard = mock.method(globalThis, 'fetch', respond)
  const inferenceGuard = mock.method(undici, 'fetch', respond)
  return { model, async close() {
    fetchGuard.mock.restore()
    inferenceGuard.mock.restore()
    socketGuard.mock.restore()
    await model.close()
  } }
}

// Function-call breakpoints observe execution independently of the driver,
// including handlers entered by imported modules rather than by this script.
export async function observeHandlers(dir, entries) {
  const session = new Session()
  session.connect()
  const post = (method, params = {}) => new Promise((resolve, reject) =>
    session.post(method, params, (error, result) => error ? reject(error) : resolve(result)))
  const log = (kind, data) => appendFileSync(join(dir, 'execution.jsonl'),
    JSON.stringify({ at: new Date().toISOString(), kind, ...data }) + '\n')
  await post('Debugger.enable')
  const labels = new Map()
  for (const [label, fn, expression] of entries) {
    globalThis.__p6Observed = fn
    const { result } = await post('Runtime.evaluate', { expression: 'globalThis.__p6Observed' })
    const { breakpointId } = await post('Debugger.setBreakpointOnFunctionCall', { objectId: result.objectId })
    labels.set(breakpointId, { label, expression })
  }
  delete globalThis.__p6Observed
  session.on('Debugger.paused', ({ params }) => {
    const match = labels.get(params.hitBreakpoints?.[0])
    if (match) session.post('Debugger.evaluateOnCallFrame', { callFrameId: params.callFrames[0].callFrameId,
      expression: match.expression, returnByValue: true }, (error, result) => {
      log(match.label, { observation: error || result.exceptionDetails ? 'unavailable' : result.result.value })
    })
    session.post('Debugger.resume')
  })
  return { log, close: () => session.disconnect() }
}

export function verifyCaptures(dir, pin, owner) {
  const load = name => JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'))
  const allowed = load('allow')
  const denied = load('deny')
  assert.deepEqual([allowed.api.status, allowed.api.digest, allowed.scopeMember, allowed.storeDigest],
    [200, pin.sha256, 1, pin.sha256])
  assert.ok(allowed.bodyDigests.includes(pin.sha256))
  assert.ok(allowed.recalls.some(r => r.appliedAt))
  assert.deepEqual([denied.api.status, denied.api.code, denied.scopeMember, denied.storeDigest],
    [404, 'MEMORY_NOT_FOUND', 0, pin.sha256])
  assert.equal(denied.api.digest, null)
  assert.deepEqual(denied.bodyDigests, [])
  assert.equal(denied.recalls.length, 0)
  assert.ok(denied.calls.some(c => c.toolName === 'memory_read' && c.success === false
    && c.outputPreview.includes('This memory is unavailable or its source is not readable here.')))
  const execution = readFileSync(join(dir, 'execution.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s))
  const starts = execution.filter(row => row.kind === 'run-handler').map(row => row.observation)
  const expected = [pin.episodeRun, load('memory-saving-turn').runId, allowed.runId, denied.runId,
    load('ticket-allow').runId, load('ticket-agent-grant-withdrawn').runId]
  assert.deepEqual(starts.map(row => row.runId).sort(), expected.sort())
  assert.ok(starts.every(row => row.attempt === 1 && row.actorId === owner.userId))
  // Restore reconstructs two controllers on one directly seeded run. It never enters executeRunJob.
  const [compacted] = load('compacted-before-withdrawal')
  assert.ok(compacted.contextViewRevision > 0)
  assert.equal(execution.filter(row => row.kind === 'context-controller' && row.observation.runId === compacted.id).length, 2)
  const { records } = load('admissions')
  assert.deepEqual(records.map(row => row.runId).sort(), [...expected, compacted.id].sort())
  assert.equal(new Set(records.map(r => r.deliveryId)).size, records.length)
  assert.ok(records.every(r => r.deliveryId && r.triggerId && r.admissionVerified && r.agentId === owner.agentId
    && r.effectiveUserId === owner.userId && r.explicitInvokerId === owner.userId
    && r.deliveryKind === 'conversation_message' && r.deliverySource === 'explicit_human_start'
    && r.admittedRevision === r.currentRevision))
}
