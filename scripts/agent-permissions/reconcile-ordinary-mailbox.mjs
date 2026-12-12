import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { caseKey } from './score.mjs'

const directory = process.argv[2]
const read = name => readFileSync(join(directory, name), 'utf8')
const json = name => JSON.parse(read(name))
const sha = value => createHash('sha256').update(value).digest('hex')
const events = read('events.jsonl').trimEnd().split('\n').map(line => JSON.parse(line))
const matching = type => events.filter(row => row.type === type)
const counts = values => Object.fromEntries([...new Set(values)].sort().map(value =>
  [value, values.filter(item => item === value).length]))
const exactly = rows => { assert.equal(rows.length, 1); return rows[0] }
const inventory = read('inventory.json')
assert.equal(sha(inventory), 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
const plan = json('plan.json')
const repeat = plan.version === 2
if (!repeat) {
  assert.equal(plan.version, undefined)
  assert.equal(sha(read('events.jsonl')), '491e7786d0bc3b19f103b9ddf27d273ff3e734c54db35dedfc2b99a1ab28a2ad')
}
const census = new Set(JSON.parse(inventory).cases.map(caseKey))
assert.equal(new Set(plan.keys.map(caseKey)).size, 2)
assert.ok(plan.keys.every(key => census.has(caseKey(key)) && key.entry === '11.03'))
const final = json('final-lineage.json')
const effects = json('final-effects.json')
assert.deepEqual([final.role, final.readOnly, final.canWrite], ['mailbox_observer', 'on', false])
assert.equal(effects.role, final.role)
assert.equal(json('before-lineage.json').starts, null)
const active = json('connected-accounts.json')
const checkpoint = json('connected-lineage.json')
assert.deepEqual([active.active, active.disconnected], [52, 0])
assert.ok(Date.parse(active.at) >= Date.parse(checkpoint.at))
assert.deepEqual(checkpoint.starts, final.starts)
assert.deepEqual(checkpoint.admissions, final.admissions)
assert.deepEqual(checkpoint.deliveries, final.deliveries)
assert.equal(matching('fixture-error').length, 0)
assert.equal(matching('phase').length, repeat ? 8 : 6)
assert.ok(matching('phase').every(r => r.total === 52 && r.rejected === 0))
const owners = plan.cases.map(c => c.owner)
assert.equal(new Set(owners).size, 52)
assert.equal(new Set(matching('connected').map(c => c.account)).size, 52)

if (repeat) {
  assert.equal(plan.cases.length, 52)
  assert.equal(new Set(plan.cases.map(c => c.filename)).size, 52)
  assert.equal(new Set(plan.cases.flatMap(c => [c.threadDigest, c.attachmentDigest])).size, 104)
  assert.equal(read('batch.exit').trim(), '0')
  const connectedEffects = json('connected-effects.json')
  assert.equal(connectedEffects.role, effects.role)
  const byToolId = (a, b) => a.id.localeCompare(b.id)
  assert.deepEqual(connectedEffects.tools.toSorted(byToolId), effects.tools.toSorted(byToolId))
  assert.deepEqual(connectedEffects.topics, effects.topics)
  assert.deepEqual(counts(effects.tools.map(tool => tool.name)),
    { gmail_thread_read: 52, gmail_attachment_read: 52, tool_catalog: 52 })
  assert.equal(matching('attachment-response').length, 52)
  assert.equal(matching('provider-read').length, 52 * 5)
  assert.equal(matching('provider-poll').length, 52)
  assert.deepEqual(effects.topics, { 'run.execute': 52, 'trigger.event.dispatch': 52,
    'run.completion.followup': 52, 'comms.sync.incremental': 52 })
  assert.deepEqual([effects.syncJobs, effects.mailEvents], [52, 52])
  assert.deepEqual(checkpoint.jobs, final.jobs)
  assert.deepEqual(checkpoint.runs, final.runs)
  assert.equal(final.starts.length, 52)
  assert.equal(final.admissions.length, 52)
}

const transport = new Map(matching('ingress').map(r => [r.owner + '/' + r.id, r]))
const intervals = matching('http').map(end => {
  const start = transport.get(end.owner + '/' + end.id)
  assert.equal(start.route, end.route)
  assert.ok(start.at < end.at)
  return { start: start.at, end: end.at, route: end.route, owner: end.owner, requestId: end.requestId }
})
function width(selected) {
  const edges = selected.flatMap(r => [[r.start, 1, r.owner], [r.end, -1, r.owner]])
    .sort((a,b) => a[0] - b[0] || a[1] - b[1])
  const active = new Set()
  let peak = 0, msAt50 = 0, msAt52 = 0, previous = 0
  for (const [time, direction, owner] of edges) {
    if (active.size === 52) msAt52 += time - previous
    if (active.size >= 50) msAt50 += time - previous
    if (direction > 0) { assert.ok(!active.has(owner)); active.add(owner) }
    else assert.ok(active.delete(owner))
    peak = Math.max(peak, active.size)
    previous = time
  }
  assert.equal(active.size, 0)
  return { requests: selected.length, peakOwners: peak, msAt50, ...(repeat ? { msAt52 } : {}) }
}
const crosswalk = []
const api = matching('resource')
const http = matching('http')
function checkConnectedAttachment(c, account, reads) {
  for (const arm of ['allow', 'deny']) {
    for (const resource of ['thread', 'attachment']) {
      const r = exactly(reads.filter(row => row.arm === arm && row.resource === resource))
      assert.equal(r.status, arm === 'allow' ? 200 : 404)
      assert.deepEqual(r.observed, arm === 'allow' ? [r.expected] : [])
    }
  }
  const file = exactly(reads.filter(r => r.arm === 'allow' && r.resource === 'attachment'))
  const response = exactly(matching('attachment-response').filter(r => r.requestId === file.requestId))
  assert.equal(response.owner, c.owner)
  assert.equal(response.digest, c.attachmentDigest)
  assert.equal(file.bodyHash, response.digest)
  assert.equal(c.mime, 'text/plain')
  assert.equal(response.mime, c.mime)
  assert.match(c.filename, /^fixture-\d+\.txt$/)
  assert.equal(response.disposition, `attachment; filename="${c.filename}"; filename*=UTF-8''${c.filename}`)
  const interval = exactly(intervals.filter(r => r.requestId === file.requestId))
  assert.ok(interval.route.endsWith('/messages/:messageId/attachments/:attachmentIndex'))
  const prefix = '/gmail/v1/users/me/'
  const message = prefix + 'messages/' + plan.ids.message
  const thread = prefix + 'threads/' + plan.ids.thread
  const bytes = message + '/attachments/' + plan.ids.attachment
  const calls = matching('provider-read').filter(r => r.owner === c.owner)
  assert.ok(calls.every(r => r.account === account.id && r.arm === 'allow'))
  assert.deepEqual(calls.map(r => [r.side, r.path]), [
    ['api', thread], ['api-attachment', message], ['api-attachment', bytes], ['worker', thread], ['worker', bytes],
  ])
  assert.ok(interval.start < calls[1].at && calls[2].at < response.at && response.at < interval.end)
  const adapterPoll = exactly(matching('provider-poll').filter(r => r.owner === c.owner))
  assert.deepEqual([adapterPoll.arm, adapterPoll.account], ['allow', account.id])
  return { digest: response.digest, mime: response.mime, filename: c.filename,
    requestId: file.requestId, providerCalls: calls.map(({ side, path, at }) => ({ side, path, at })) }
}

for (const c of plan.cases) {
  const account = exactly(effects.accounts.filter(r => r.owner === c.owner))
  assert.equal(account.status, 'disconnected')
  assert.equal(account.team, c.team)
  assert.equal(exactly(effects.members.filter(r => r.user === c.owner)).role, 'member')
  const connected = exactly(matching('connected').filter(r => r.owner === c.owner))
  assert.equal(connected.account, account.id)
  const trigger = exactly(final.triggers.filter(r => r.id === connected.trigger && r.owner === c.owner))
  const delivery = exactly(final.deliveries.filter(r => r.trigger_id === trigger.id))
  const run = exactly(final.runs.filter(r => r.trigger_delivery_id === delivery.id))
  assert.equal(run.effective_user, c.owner)
  assert.equal(run.team, c.team)
  const admission = exactly(final.admissions.filter(r => r.run === run.id))
  assert.ok(admission.verified && admission.deliveries.includes(delivery.id))
  const start = exactly(final.starts.filter(r => r.run === run.id))
  assert.equal(start.thread, connected.thread)
  assert.equal(run.status, 'completed')
  assert.equal(delivery.source, 'comms.sync')
  assert.equal(delivery.status, 'delivered')
  assert.equal(admission.deliveries.length, 1)
  const claim = exactly(matching('claim').filter(r => r.run === run.id))
  const reads = api.filter(r => r.owner === c.owner)
  assert.equal(reads.length, 4)
  for (const r of reads) {
    const actor = exactly(http.filter(h => h.owner === c.owner && h.requestId === r.requestId))
    assert.deepEqual([actor.principal, actor.roles, actor.team, actor.auth, actor.status],
      [c.owner, ['member'], c.team, 'session', r.status])
    assert.equal(r.account, account.id)
    assert.equal(r.expected, r.resource === 'thread' ? c.threadDigest : c.attachmentDigest)
    assert.ok(r.observed.every(hash => hash === r.expected))
  }
  const tools = effects.tools.filter(row => row.run === run.id && ['gmail_thread_read','gmail_attachment_read'].includes(row.name))
  const worker = tools.map(tool => {
    const body = JSON.parse(tool.output.split('\n\n')[0])
    const digest = sha(tool.name === 'gmail_thread_read' ? body[0].body : body.text)
    assert.equal(digest, tool.name === 'gmail_thread_read' ? c.threadDigest : c.attachmentDigest)
    assert.ok(tool.success)
    return { id: tool.id, name: tool.name, digest }
  })
  assert.deepEqual(worker.map(r => r.name).sort(), ['gmail_attachment_read','gmail_thread_read'])
  let attachment
  if (repeat) {
    const job = exactly(final.jobs.filter(r => r.id === claim.job))
    assert.deepEqual([job.run, job.status, run.agent_id, run.thread_id], [run.id, 'done', c.agent, connected.thread])
    assert.deepEqual(trigger.origin, { organizationId: c.org, projectId: c.project, teamId: c.team, userId: c.owner })
    attachment = checkConnectedAttachment(c, account, reads)
  }
  const before = exactly(matching('poll').filter(r => r.owner === c.owner && r.arm === 'allow'))
  const after = exactly(matching('poll').filter(r => r.owner === c.owner && r.arm === 'deny'))
  assert.equal(before.jobs.length, 1)
  assert.deepEqual(after.jobs, before.jobs)
  const disconnect = exactly(matching('disconnect').filter(r => r.owner === c.owner))
  const signed = exactly(http.filter(h => h.owner === c.owner && h.requestId === disconnect.requestId))
  assert.deepEqual([signed.method,signed.principal,signed.roles,signed.status], ['DELETE',c.owner,['member'],204])
  assert.ok(before.at < disconnect.at && disconnect.at < after.at)
  assert.ok(reads.every(r => r.arm === 'allow' ? r.at < disconnect.at : r.at > disconnect.at))
  assert.ok(!matching('provider-read').some(r => r.owner === c.owner && r.at > disconnect.at))
  crosswalk.push({ owner: c.owner, account: account.id, trigger: trigger.id, delivery: delivery.id, run: run.id,
    ...(repeat ? { attachment } : {}), job: claim.job, admission, start: start.sequence,
    worker, pollJobs: after.jobs, disconnect: disconnect.requestId,
    reads: reads.map(({ requestId, resource, arm, status, observed }) => ({ requestId, resource, arm, status, observed })) })
}
assert.equal(matching('provider-poll').filter(r => r.arm === 'deny').length, 0)
assert.equal(matching('provider-read').filter(r => r.arm === 'deny').length, 0)
const keys = plan.keys.map(key => {
  const file = key.operation === 'read-mail-attachment'
  const rows = api.filter(r => r.resource === (file ? 'attachment' : 'thread'))
  const allow = rows.filter(r => r.arm === 'allow')
  const deny = rows.filter(r => r.arm === 'deny')
  return { key: JSON.parse(caseKey(key)), verdict: 'OPEN',
    apiAllow: counts(allow.map(r => r.status)), apiAllowExpectedMarker: allow.filter(r => r.observed.includes(r.expected)).length,
    apiDeny: counts(deny.map(r => r.status)), apiDenyWithheld: deny.filter(r => !r.observed.length).length,
    workerAllowExpectedMarker: crosswalk.filter(r => r.worker.some(tool => tool.name ===
      (file ? 'gmail_attachment_read' : 'gmail_thread_read'))).length,
    denyWorkerReads: 0, reason: 'Disconnect stopped the poll before a new dispatch or comparable agent resource call.' }
})
const widths = Object.fromEntries(['allow','deny'].map(arm => {
  const ids = new Set(api.filter(r => r.arm === arm).map(r => r.requestId))
  return [arm, width(intervals.filter(r => ids.has(r.requestId)))]
}))
if (repeat) {
  const ids = new Set(api.filter(r => r.arm === 'allow' && r.resource === 'attachment').map(r => r.requestId))
  widths.connectedAttachments = width(intervals.filter(r => ids.has(r.requestId)))
  assert.equal(widths.connectedAttachments.requests, 52)
  assert.equal(widths.connectedAttachments.peakOwners, 52)
  assert.ok(widths.connectedAttachments.msAt52 > 0)
}
const report = { product: JSON.parse(inventory).sourceRevision, verdict: 'OPEN', qualifiedKeys: [],
  keys, eventCount: events.length, events: counts(events.map(r => r.type)), toolEvents: counts(effects.tools.map(r => r.name)),
  providerReads: counts(matching('provider-read').map(r => r.side + ' ' + r.path)), widths,
  topics: effects.topics, syncJobs: effects.syncJobs, mailEvents: effects.mailEvents,
  fullInventoryKeys: census.size, starts: final.starts.length, admissions: final.admissions.length, crosswalk }
console.log(JSON.stringify(report, null, 2))
process.exitCode = 2