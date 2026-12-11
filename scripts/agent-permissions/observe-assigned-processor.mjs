import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const plan = JSON.parse(readFileSync('/driver/plan.json'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(readFileSync(new URL(import.meta.url))), plan.observer.collectorSha256)
const deadline = Date.now() + 300_000
async function wait(path) {
  while (!existsSync(path)) {
    assert.ok(Date.now() < deadline, 'Observer timeout at ' + path)
    await delay(100)
  }
}
const entries = []
const record = (event, fields) => appendFileSync('/observed/debug.jsonl',
  JSON.stringify({ event, timestamp: new Date().toISOString(), ...fields }) + '\n')
const release = name => writeFileSync('/release/' + name, '', { flag: 'wx' })
await wait('/driver/armed.ready')
const targets = await (await fetch('http://127.0.0.1:9229/json/list')).json()
assert.equal(targets.length, 1)
const ws = new WebSocket(targets[0].webSocketDebuggerUrl)
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
const requests = new Map(), scripts = new Map()
let seq = 0, breakpoint
function send(method, params = {}) {
  const id = ++seq
  return new Promise((resolve, reject) => {
    requests.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function capture(pause) {
  assert.deepEqual(pause.hitBreakpoints, [breakpoint])
  const frame = pause.callFrames[0]
  const url = scripts.get(frame.location.scriptId)
  assert.equal(url.split('?')[0], 'file:///src/worker/src/task-sets/processor.ts')
  assert.equal(frame.functionName, 'processTaskSetItem')
  const { result, exceptionDetails } = await send('Debugger.evaluateOnCallFrame', {
    callFrameId: frame.callFrameId, returnByValue: true, throwOnSideEffect: true,
    expression: '({run:claim.attempt.runId,attempt:claim.attempt.id,item:claim.item.id,set:claim.set.id,' +
      'team:claim.set.launchOrigin.tenant.teamId,principal:claim.set.launchOrigin.actor.actorId})',
  })
  assert.equal(exceptionDetails, undefined)
  // Sample the target's monotonic clock at the pause. The fixture's completion uses the same clock.
  const clock = await send('Debugger.evaluateOnCallFrame', {callFrameId:frame.callFrameId, expression:'performance.now()'})
  const hit = { ...result.value, at:clock.result.value, url, functionName:frame.functionName, location:frame.location }
  assert.ok(Number.isFinite(hit.at))
  entries.push(hit)
  record('entry', hit)
  await send('Debugger.resume')
}
ws.onmessage = ({data}) => {
  const msg = JSON.parse(data)
  if (msg.id) {
    const request = requests.get(msg.id)
    requests.delete(msg.id)
    if (msg.error) request.reject(new Error(JSON.stringify(msg.error)))
    else request.resolve(msg.result)
  } else if (msg.method === 'Debugger.scriptParsed') scripts.set(msg.params.scriptId, msg.params.url)
  else if (msg.method === 'Debugger.paused') void capture(msg.params)
}
await send('Debugger.enable')
const fn = await send('Runtime.evaluate', { expression:'globalThis.__assignedProcessor' })
assert.equal(fn.result.type, 'function')
;({ breakpointId: breakpoint } = await send('Debugger.setBreakpointOnFunctionCall', { objectId:fn.result.objectId }))
record('armed', { breakpoint, planSha256:sha(readFileSync('/driver/plan.json')) })
release('armed')
await wait('/driver/calibrated.ready')
assert.deepEqual(entries.map(x=>x.item), [plan.observer.calibration])
await wait('/observed/item-first-start-sql.json')
const sql = JSON.parse(readFileSync('/observed/item-first-start-sql.json'))
assert.deepEqual([sql.role,sql.readOnly,sql.canWrite], ['resource_reader','on',false])
assert.deepEqual(sql.admissions.map(a=>[a.run,a.verified]), [[entries[0].run,true]])
record('calibrated', { run:entries[0].run, snapshotSha256:sha(readFileSync('/observed/item-first-start-sql.json')) })
release('calibrated')
await wait('/driver/settled.ready')
record('settled', { count:entries.length })
await send('Debugger.disable')
ws.close()
release('settled')
