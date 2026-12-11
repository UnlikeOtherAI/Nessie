import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [raw, output, reference, inventoryDigest, revision] = process.argv.slice(2)
const sha = value => createHash('sha256').update(value).digest('hex')
const json = file => JSON.parse(readFileSync(join(raw,file)))
const lines = file => readFileSync(join(raw,file),'utf8').trimEnd().split('\n').map(line => JSON.parse(line))
const save = (dir, file, data) => {
  const bytes = JSON.stringify(data,null,2) + '\n'
  writeFileSync(join(dir,file), bytes, {flag:'wx'})
  return {file, sha256:sha(bytes)}
}
const one = (rows, match) => {
  const found = rows.filter(match)
  assert.equal(found.length,1)
  return found[0]
}
function concurrency(intervals) {
  const edges = intervals.flatMap(([start,end]) => [[start,1],[end,-1]])
    .sort((a,b) => a[0]-b[0] || a[1]-b[1])
  let active = 0, peak = 0, previous = edges[0][0], at50ms = 0
  for (const [time,change] of edges) {
    if (active >= 50) at50ms += time-previous
    active += change
    peak = Math.max(peak,active)
    previous = time
  }
  return { peak, at50ms }
}
const plan = json('plan.json')
assert.equal(sha(readFileSync(join(raw,'plan.json'))), readFileSync(join(raw,'plan.sha256'),'utf8').split(' ')[0])
const referenceBytes = readFileSync(reference)
assert.equal(sha(referenceBytes), inventoryDigest ?? '5dd973733f57a80ed5d4efd8b50ba5282df55f6ee84c9c4688aa8af89fb0a37a')
const manifest = inventoryDigest ? { batches: [] } : JSON.parse(referenceBytes)
if (inventoryDigest) {
  const inventory = JSON.parse(referenceBytes)
  assert.equal(inventory.sourceRevision, revision)
  assert.equal(plan.product, revision)
  assert.equal(plan.fixtureRevision, revision)
  assert.deepEqual(Object.keys(plan.groups), ['item'])
  assert.ok(inventory.cases.some(row => Object.entries(plan.groups.item.key).every(([axis, value]) => row[axis] === value)))
  assert.ok(plan.observer)
}
const ids = new Set()
const summary = {}
const roles = ['apiDecision','apiEffect','agentDecision','agentEffect','start','admission']
mkdirSync(output)
for (const [name,group] of Object.entries(plan.groups)) {
  const item = name === 'item'
  const http = lines(name + '-http.jsonl')
  const db = json(name + '-sql.json')
  assert.deepEqual([db.role,db.canWrite,db.readOnly],['resource_reader',false,'on'])
  const observed = item && plan.observer
  const firstPath = observed ? 'observed/item-first-start-sql.json' : 'item-first-start-sql.json'
  const first = item && json(firstPath)
  const entries = observed ? lines('observed/debug.jsonl') : []
  if (observed) {
    const processorBlob = inventoryDigest
      ? execFileSync('git', ['rev-parse', revision + ':worker/src/task-sets/processor.ts'], { encoding: 'utf8' }).trim()
      : '3b37532076c3d25e3ab0ad41e65852562d6fc975'
    assert.equal(observed.processorBlob, processorBlob)
    const collector = readFileSync(join(raw,'observed/observe-assigned-processor.mjs'))
    assert.equal(observed.collectorSha256, sha(collector))
    const canonical = bytes => bytes.toString().replaceAll('\r\n','\n')
    const current = readFileSync(new URL('./observe-assigned-processor.mjs',import.meta.url))
    if (inventoryDigest || canonical(collector) !== canonical(current)) {
      const expected = inventoryDigest ? revision + ':scripts/agent-permissions/observe-assigned-processor.mjs'
        : '70c82c3e432a9f2eabc2dd3d8787957627ab3c7d'
      assert.equal(canonical(collector), canonical(execFileSync('git', ['cat-file', 'blob', expected])))
    }
    assert.equal(entries[0].event,'armed')
    assert.equal(entries[0].planSha256,sha(readFileSync(join(raw,'plan.json'))))
    assert.deepEqual(entries.slice(1,4).map(x=>x.event),['entry','calibrated','entry'])
    assert.deepEqual([entries[1].item,entries[2].run],[observed.calibration,entries[1].run])
    assert.equal(entries[2].snapshotSha256,sha(readFileSync(join(raw,firstPath))))
    assert.deepEqual(first.admissions.map(x=>[x.run,x.verified]),[[entries[1].run,true]])
    assert.deepEqual([entries.at(-1).event, entries.at(-1).count], ['settled',group.drivers.length])
    assert.equal(entries.filter(x=>x.event === 'entry').length, group.drivers.length)
  }
  const runs = json(name + '-runs.json')
  if (observed) {
    assert.equal(runs.length,group.drivers.length)
    assert.equal(db.admissions.length,group.drivers.length)
    assert.equal(new Set(runs.map(run=>run.run)).size,runs.length)
    assert.equal(first.runs.length,1)
    assert.equal(first.runs[0].id,entries[1].run)
    assert.deepEqual([first.canWrite,first.readOnly,first.role],[false,'on','resource_reader'])
  }
  const events = item ? lines('item-events.jsonl') : []
  const captures = new Map()
  const intervals = []
  const processorIntervals = [], actualIntervals = []
  if (!item) {
    for (const {file,sha256} of json('policy/index.json').data.hashes) {
      assert.equal(sha(readFileSync(join(raw,'policy',file))),sha256,file)
    }
  }
  for (const row of group.drivers) {
    for (const id of [...Object.values(row.attempts), ...Object.values(row.receipts)]) {
      assert.ok(!ids.has(id)); ids.add(id)
    }
    const get = one(http,x => x.phase === 'send' && x.attempt === row.attempts.api)
    const begin = one(http,x => x.phase === 'request' && x.id === get.id)
    const data = JSON.parse(get.body)
    const allow = row.arm === 'allow'
    assert.deepEqual([get.auth,get.actor.actorId,get.team,get.actor.roles],['session',row.principal,group.identity.teamId,['member']])
    assert.equal(get.url,item ? '/api/task-sets/' + row.taskScope + '/items/' + row.target :
      '/api/threads/' + row.taskScope + '/messages/' + row.target)
    assert.equal(String(get.status),row.signals.api)
    const record = item ? data.data : data.data?.message
    const value = item ? record?.input : record?.content
    if (allow) assert.deepEqual([record.id,sha(value)], [row.target,row.expectedDigest])
    else {
      assert.equal(data.error.code,item ? 'TASK_SET_SOURCE_ACCESS' : 'THREAD_NOT_FOUND')
      assert.ok(!get.body.includes(row.marker))
    }
    const rolesSeen = {}
    const add = (role, requestId, fields) => {
      const api = role.startsWith('api')
      rolesSeen[role] = { requestId, attempt:row.attempts[api?'api':'agent'], receiptId:row.receipts[role],
        target:row.target, taskScope:row.taskScope, operation:group.key.operation,
        grantRevision:row.grantRevision, fixtureRevision:plan.fixtureRevision, team:get.team,
        principal:get.actor.actorId,...fields }
    }
    add('apiDecision',get.requestId,{decision:row.arm,signal:String(get.status)})
    add('apiEffect',get.requestId,{results:allow?[value]:[],forbidden:[]})
    if (!row.calibration) intervals.push([begin.at,get.at])
    if (!item) {
      const variant = row.calibration ? 'configured-calibration' : allow ? 'configured-allow' : 'configured-revoked'
      const capture = suffix => json('policy/'+variant+'-'+suffix+'.json').data
      const worker = capture('worker')
      const admitted = one(capture('admission').admitted,r => r.threadId === row.taskScope)
      const delivery = admitted.triggerDelivery
      const run = one(runs,r => r.run === admitted.id && r.thread === row.taskScope)
      const speaker = group.identity.outsiderId
      assert.equal(capture('http').policy.principal,row.principal)
      assert.equal(capture('decision').decisions[0].input.usage.actorId,speaker)
      assert.deepEqual([delivery.payload.speakerId,delivery.payload.ownerId], [speaker,row.principal])
      assert.deepEqual([worker.settledRun.payload.actorContext.actor.actorId,worker.finalRun.id],
        [row.principal,run.run])
      assert.ok(one(db.admissions,a => a.run === run.run).deliveries.includes(delivery.id))
      assert.deepEqual([worker.wire,worker.physical,run.started], [[],[],null])
      assert.equal(worker.finalRun.status,allow ? 'pending' : 'cancelled')
      if (!allow) {
        assert.equal(capture('withdrawal').status,204)
        const {control,target} = capture('source-control')
        assert.deepEqual([control.status,control.principal,target],[200,speaker,row.target])
        assert.equal(JSON.parse(control.body).data.message.content,row.marker)
      }
    } else {
      const event = type => one(events,x=>x.event === type && x.workerAttempt === row.attempts.agent)
      const start = one(http,x=>x.phase === 'send' && x.attempt === row.attempts.agent)
      assert.deepEqual([start.method,start.status,start.url,start.actor.actorId,start.auth],
        ['POST',200,'/api/task-sets/'+row.taskScope+'/actions',row.principal,'session'])
      const claim = event('claimed'), entry = event('processor-entry'), end = event('processor-return')
      const run = one(runs,x=>x.item === row.target && x.set === row.taskScope)
      assert.deepEqual([claim.runId,entry.runId,end.runId,claim.attemptId], [run.run,run.run,run.run,run.attempt])
      assert.ok(run.started && entry.at < end.at)
      if (!row.calibration) processorIntervals.push([entry.at,end.at])
      const receipt = one(db.admissions,x=>x.run === run.run)
      const origin = run.origin
      assert.deepEqual([origin.actor.actorId,origin.tenant.teamId,receipt.verified],[row.principal,get.team,true])
      const lineage = receipt.nested
      const root = one(db.deliveries,x=>x.id === lineage.rootDeliveryId && x.trigger_id === lineage.rootTriggerId)
      const child = one(db.deliveries,x=>x.id === lineage.deliveryId && x.trigger_id === lineage.triggerId)
      assert.equal(child.source,'nested_agent_start')
      assert.equal(root.id,run.controller)
      const trigger = one(db.triggers,x=>x.id === root.trigger_id)
      if (!allow) {
        const withdrawal = event('withdrawal')
        assert.equal(withdrawal.leave.status,204)
        assert.equal(JSON.parse(withdrawal.before.body).data.input,row.marker)
        const restored = event('restored')
        assert.deepEqual([restored.restore.status,restored.restore.principal,restored.control.principal],
          [204,group.identity.outsiderId,row.principal])
        assert.equal(JSON.parse(restored.control.body).data.input,row.marker)
        if (observed) {
          for (const response of [withdrawal.before,withdrawal.leave,restored.restore,restored.control]) {
            const signed = one(http,x=>x.phase === 'send' && x.requestId === response.requestId)
            assert.deepEqual([signed.auth,signed.actor.actorId,signed.team,signed.method,signed.url,signed.status,signed.body ?? ''],
              ['session',response.principal,get.team,response.method,response.url,response.status,response.body])
          }
        }
      }
      assert.equal(end.result,allow ? claim.journal : 'TASK_SET_SOURCE_ACCESS')
      assert.deepEqual(end.reads,allow ? [row.marker,row.marker] : [])
      add('agentDecision',run.run,{decision:row.arm,signal:allow?'assigned-input':end.result})
      // One assigned item. Preserve both accesses (row validation and journal completion).
      add('agentEffect',run.run,{results:end.reads.slice(0,1),forbidden:[],inputAccesses:end.reads})
      assert.ok(first.admissions.some(x=>x.run === run.run) || !row.calibration)
      if (row.calibration || !first.admissions.some(x=>x.run === run.run)) {
        add('admission',run.run,{executions:[{executionId:run.run,triggerId:child.trigger_id,
          rootTriggerId:root.trigger_id,occurrenceId:child.id,parentTriggerId:lineage.parentTriggerId,
          configuredBy:trigger.owner,invokedBy:start.actor.actorId,responsible:lineage.responsibleSubject,
          principal:origin.actor.actorId,source:root.source,childSource:child.source}]})
      }
      if (observed) {
        const hit = one(entries,x=>x.event === 'entry' && x.item === row.target)
        assert.deepEqual([hit.run,hit.attempt,hit.set,hit.team,hit.principal,hit.functionName,hit.url.split('?')[0]],
          [run.run,run.attempt,row.taskScope,get.team,row.principal,'processTaskSetItem',
            observed.processorUrl ?? 'file:///src/worker/src/task-sets/processor.ts'])
        assert.ok(entry.at <= hit.at && hit.at <= end.at)
        if (!row.calibration) actualIntervals.push([hit.at,end.at])
        add('start',hit.run,{...group.key, team:hit.team,principal:hit.principal,executionIds:[hit.run]})
      }
      // A fixture call-site timestamp and a prior SQL claim cannot independently witness processor entry.
    }
    captures.set(row,rolesSeen)
  }
  const calibration = group.drivers.find(r=>r.calibration)
  const cal = captures.get(calibration)
  const witnesses = Object.fromEntries(roles.map(role=>[role,name+'-'+role]))
  for (const pair of new Set(group.drivers.filter(r=>!r.calibration).map(r=>r.pair))) {
    const batch = observed ? 'processor-entry-'+pair : 'source-item-'+name+'-'+pair
    const dir = join(output,batch)
    mkdirSync(dir)
    const arms = group.drivers.filter(r=>r.pair === pair)
    const scoredPlan = {build:plan.product,observers:{},cases:[{...group.key,team:group.identity.teamId,
      fixtureRevision:plan.fixtureRevision,observers:witnesses,...Object.fromEntries(arms.map(r=>[r.arm,r]))}]}
    const files = []
    for (const role of roles) {
      if (!cal[role]) continue
      const observer = witnesses[role]
      const calibration = JSON.stringify(cal[role])
      scoredPlan.observers[observer] = { role,calibrationDigest:sha(calibration) }
      files.push(save(dir,role+'.json',{build:plan.product,observer,calibration,records:arms.flatMap(r=>captures.get(r)[role]??[])}))
    }
    const p = save(dir,'plan.json',scoredPlan), i = save(dir,'index.json',{files})
    manifest.batches.push({name:batch,plan:{...p,file:batch+'/'+p.file},index:{...i,file:batch+'/'+i.file}})
  }
  summary[name] = { measuredDrivers:intervals.length, requestToSend:concurrency(intervals),
    ...(observed && { processorEntryToReturn: concurrency(actualIntervals) }),
    ...(item && { processorDispatchToReturn:concurrency(processorIntervals) }) }
}
if (inventoryDigest) {
  assert.equal(manifest.batches.length, 25)
  assert.equal(summary.item.measuredDrivers, 50)
  assert.equal(summary.item.requestToSend.peak, 50)
  assert.ok(summary.item.requestToSend.at50ms > 0)
  assert.equal(summary.item.processorEntryToReturn.peak, 50)
  assert.ok(summary.item.processorEntryToReturn.at50ms > 0)
  save(output,'batches.json',manifest.batches)
} else save(output,'manifest.json',manifest)
save(output,'width.json',summary)
