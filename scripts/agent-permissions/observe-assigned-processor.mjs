import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const driver = process.env.NESSIE_ITEM_OUTPUT ?? '/driver'
const observed = process.env.NESSIE_ITEM_OBSERVATIONS ?? '/observed'
const releases = process.env.NESSIE_ITEM_RELEASE ?? '/release'
const planPath = join(driver, 'plan.json')
const plan = JSON.parse(readFileSync(planPath))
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
const record = (event, fields) => appendFileSync(join(observed, 'debug.jsonl'),
  JSON.stringify({ event, timestamp: new Date().toISOString(), ...fields }) + '\n')
const release = name => writeFileSync(join(releases, name), '', { flag: 'wx' })
await wait(join(driver, 'armed.ready'))
let address
if (process.env.NESSIE_ITEM_SUBJECT_PID) {
  const subject = JSON.parse(readFileSync(join(driver, 'inspector.json')))
  assert.equal(subject.pid, Number(process.env.NESSIE_ITEM_SUBJECT_PID))
  address = new URL(subject.address)
  assert.equal(address.protocol, 'ws:')
  assert.equal(address.hostname, '127.0.0.1')
} else {
  const targets = await (await fetch('http://127.0.0.1:9229/json/list')).json()
  assert.equal(targets.length, 1)
  address = targets[0].webSocketDebuggerUrl
}
const ws = new WebSocket(address)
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
  assert.equal(url.split('?')[0], plan.observer.processorUrl ?? 'file:///src/worker/src/task-sets/processor.ts')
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
record('armed', { breakpoint, planSha256:sha(readFileSync(planPath)) })
release('armed')
await wait(join(driver, 'calibrated.ready'))
assert.deepEqual(entries.map(x=>x.item), [plan.observer.calibration])
const calibration = join(observed, 'item-first-start-sql.json')
await wait(calibration)
const sql = JSON.parse(readFileSync(calibration))
assert.deepEqual([sql.role,sql.readOnly,sql.canWrite], ['resource_reader','on',false])
assert.deepEqual(sql.admissions.map(a=>[a.run,a.verified]), [[entries[0].run,true]])
record('calibrated', { run:entries[0].run, snapshotSha256:sha(readFileSync(calibration)) })
release('calibrated')
await wait(join(driver, 'settled.ready'))
record('settled', { count:entries.length })
await send('Debugger.disable')
ws.close()
release('settled')
