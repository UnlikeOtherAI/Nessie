import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, link, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { TASK_NOT_REACHABLE } from '../../src/mcp/tools/boards.js'
import { awaitWeeklyObserver } from './weekly-publication-observer-gate.mjs'
import { weeklyRecipientStage as stageOf, weeklyReuseKeys } from './weekly-recipient-operations.mjs'

const sha = data => createHash('sha256').update(data).digest('hex')
const threadPath = id => '/api/v1/messaging/threads/' + id + '/messages'
const ticketPath = id => '/api/v1/tasks/' + id + '/comments'
const writeChannel = 'nessie_channels_message_send'
const readChannel = 'nessie_channels_messages_read'
const writeTicket = 'nessie_task_comment_add'
const readTicket = 'nessie_task_comment_list'
const axes = ['entry', 'transport', 'principalMode', 'operation', 'stage', 'audience']

function reuseText(posts) {
  const [first, second] = posts
  return second ? 'Weekly change from ' + first.content + ' to ' + second.content + ': ' +
    (Number(second.content) - Number(first.content)) : 'Published weekly count: ' + first.content
}

async function collectReuseInputs(client, items) {
  const receipts = []
  for (const item of items) {
    const { metadata: { side, threadId, sourceAttempts } } = item
    const messages = []
    for (const { postId, attempt } of sourceAttempts) {
      const api = side === 'api'
      const response = api ? await client.request('GET', threadPath(threadId) + '/' + postId, undefined, { attempt })
        : await client.call(readChannel, { threadId }, { attempt })
      assert.equal(response.receipt.status, 200)
      const message = api ? response.data.data.message : response.data.messages.find(row => row.id === postId)
      assert.equal(message?.id, postId)
      messages.push(message)
      receipts.push(response.receipt)
    }
    item.value = reuseText(messages)
  }
  return receipts
}

async function readyPlan(plan) {
  const directory = process.env.NESSIE_WEEKLY_OBSERVER_DIR
  if (!directory) return
  assert.match(plan.sourceRevision ?? '', /^[0-9a-f]{40}$/)
  const raw = await readFile(process.env.NESSIE_WEEKLY_INVENTORY_PATH)
  assert.equal(sha(raw), plan.inventorySha256)
  const temporary = join(dirname(directory), '.ready-plan-' + randomUUID())
  await writeFile(temporary, JSON.stringify(plan) + '\n', { flag: 'wx' })
  try {
    await link(temporary, join(dirname(directory), 'ready-plan.json'))
  } finally {
    await unlink(temporary)
  }
}

function describeAttempt({ row, number, stage, arm, side, target, posts, grant, control, witness, credentialId }) {
  const read = ['initial', 'withdrawn', 'membership', 'ticket-read'].includes(stage)
  const ticket = stage.startsWith('ticket-')
  const reuse = stage.startsWith('reuse')
  const value = reuse ? reuseText(posts) : ticket
    ? (read ? control.body : posts.map(post => 'Published count: ' + post.content).join('\n'))
    : (read ? posts[0].content : 'Weekly comparison ' + number + ' quotes ' + posts[0].content)
  const signal = side === 'api' ? 'HTTP ' + (arm === 'deny' ? '404' : read ? '200' : '201')
    : arm === 'allow' ? 'MCP_RESULT' : ticket ? TASK_NOT_REACHABLE : 'NOT_FOUND'
  const metadata = { attempt: randomUUID(), key: row.key, side, arm, batch: stage,
    ...Object.fromEntries(axes.map((axis, index) => [axis, row.key[index]])), principal: witness,
    channelId: target.channelId, threadId: target.threadId, taskScope: target.threadId,
    targetId: ticket ? target.ticketId : posts[0].id,
    grantRevision: grant.id + ':' + (stage === 'initial' ? 'active' : 'withdrawn') + ':' + credentialId + ':' + stage + ':' + arm,
    sourceGrantId: grant.id, credentialId,
    ...(reuse && { sourceAttempts: posts.map(post => ({ postId: post.id, attempt: randomUUID() })) }),
    signal, starts: 0, ...(arm === 'allow' ? { expectedDigest: sha(value) } : {}) }
  return { metadata, stage, value: reuse ? undefined : value, ticket, read, target, posts, control }
}

async function runAttempt(client, observer, item, credentials, userId) {
  const { metadata, stage, value, ticket, read, target, posts, control } = item
  const { attempt, signal, arm, side } = metadata
  const options = { attempt }
  if (stage === 'ticket-quote') options.token = credentials.writer.token
  if (stage === 'ticket-read') options.token = credentials.reader.token
  const api = side === 'api'
  const allowed = arm === 'allow'
  const { threadId, ticketId } = target
  const { id: rootMessageId } = posts[0]
  let response
  let material
  let effectId
  if (ticket) {
    response = api ? await client.request(read ? 'GET' : 'POST', ticketPath(ticketId),
      read ? undefined : { body: value }, options)
      : await client.call(read ? readTicket : writeTicket, { taskId: ticketId, ...(read ? {} : { body: value }) }, options)
    if (allowed && read) {
      const responseData = api ? response.data.data : response.data
      material = responseData.comments.find(row => row.id === control.id)?.body
    }
    if (allowed && !read) {
      effectId = (api ? response.data.data : response.data.comment).id
      const actual = (await observer.comments(ticketId)).find(row => row.id === effectId)
      assert.equal(actual?.userId, userId)
      material = actual.body
    }
  } else {
    const channel = threadPath(threadId)
    response = api
      ? await client.request(read ? 'GET' : 'POST', read ? channel + '/' + rootMessageId : channel,
        read ? undefined : { rootMessageId, content: value }, options)
      : await client.call(read ? readChannel : writeChannel, { threadId,
        ...(read ? {} : { rootMessageId, content: value }) }, options)
    if (allowed && read) material = api ? response.data.data.message.content
      : response.data.messages.find(row => row.id === rootMessageId)?.content
    if (allowed && !read) {
      effectId = api ? response.data.data.message.id : response.data.messageId
      const actual = (await observer.messages(threadId)).find(row => row.id === effectId)
      assert.equal(actual?.userId, userId)
      assert.equal(actual?.rootMessageId, rootMessageId)
      material = actual.content
    }
  }
  if (api) {
    assert.equal('HTTP ' + response.receipt.status, signal, JSON.stringify(response.data))
    if (!allowed) assert.equal(response.data.data, undefined)
  } else if (!allowed) {
    assert.equal(ticket ? response.data.error : response.data.code, signal)
    assert.equal(response.data.messages ?? response.data.comments ?? response.data.comment, undefined)
  } else {
    assert.equal(response.receipt.isError, false)
  }
  if (allowed) assert.equal(material, value)
  return { ...metadata, requestId: response.receipt.actionRequestId, receipt: response.receipt,
    decision: arm, results: allowed ? [material] : [], forbidden: [], effectId }
}

export async function checkWeeklyRecipientMatrix({ t, db, database, observer, client, authority, f, credentialId, quoteOnly }) {
  const { sweepDueScheduledTriggers } = await import('../../../worker/src/control/trigger-scheduler.js')
  const { startWeeklyRecipientCalibration } = await import('../../../worker/test-harness/weekly-recipient-start-calibration.js')
  const { seedDefaultPolicies } = await import('../../src/services/policy-seed.js')
  await db.$transaction(tx => seedDefaultPolicies(tx, f.selected.organizationId, f.ada))
  const { comparison } = f
  assert.ok(comparison)
  const primary = { ...f.destination, triggerId: f.triggerId, ticketId: f.ticketId }
  const ticketDeny = { ...comparison.ticketSource, ticketId: comparison.ticketId }
  const scopes = ['channels_read', 'boards_read']
  const credentials = { writer: await client.mint([...scopes, 'boards_write']),
    alternateWriter: await client.mint([...scopes, 'boards_write']), reader: await client.mint(scopes) }
  const publications = [primary, comparison.restricted, ...(comparison.departing ? [comparison.departing] : [])]
  const targets = [...publications, ...(quoteOnly ? [] : [ticketDeny]), comparison.calibration]
  const asAda = { userId: f.ada }
  async function consent(target, authorize) {
    const path = '/api/v1/workflows/triggers/' + target.triggerId + '/weekly-projection'
    const proposal = await client.request('GET', path, undefined, asAda)
    assert.equal(proposal.receipt.status, 200)
    assert.equal(proposal.data.data.eligible, true)
    const result = await client.request('POST', path, { authorize, expectedScope: proposal.data.data.expectedScope }, asAda)
    assert.equal(result.receipt.status, 200, JSON.stringify(result.data))
  }
  for (const target of publications) await consent(target, true)
  for (const now of [f.firstWednesday, f.secondWednesday]) {
    await sweepDueScheduledTriggers(db, { now, limit: publications.length, humanAuthorityAdmission: authority.humanAuthority })
  }
  const postsByThread = new Map()
  const grantsByThread = new Map()
  for (const target of publications) {
    const posts = (await observer.messages(target.threadId)).sort((a, b) => Number(a.content) - Number(b.content))
    assert.deepEqual(posts.map(post => post.content), ['17', '29'])
    postsByThread.set(target.threadId, posts)
    const [grant] = await observer.grants(target.triggerId)
    assert.ok(grant)
    grantsByThread.set(target.threadId, grant)
  }
  const controllingComments = new Map()
  for (const target of quoteOnly ? [] : [primary, ticketDeny]) {
    const body = 'Retained weekly excerpts 17 and 29'
    const comment = await client.request('POST', ticketPath(target.ticketId), { body }, asAda)
    assert.equal(comment.receipt.status, 201, JSON.stringify(comment.data))
    assert.equal(comment.data.data.body, body)
    controllingComments.set(target.ticketId, comment.data.data)
  }

  const freeze = JSON.parse(await readFile(new URL('./weekly-publication-recipient-keys.json', import.meta.url)))
  const rows = [...freeze.cases, ...weeklyReuseKeys.map(key => ({ key }))]
    .filter(({ key }) => quoteOnly ? stageOf[key[3]] === 'quote' : Object.hasOwn(stageOf, key[3]))
  assert.equal(rows.length, quoteOnly ? 2 : 14)
  const groups = Object.fromEntries(Object.values(stageOf).map(stage => [stage, []]))
  for (const [number, row] of rows.entries()) {
    const stage = stageOf[row.key[3]]
    for (const arm of ['allow', 'deny']) {
      const alternate = stage.startsWith('ticket-') ? ticketDeny
        : stage === 'membership' || stage.startsWith('reuse') ? comparison.departing : comparison.restricted
      const target = arm === 'allow' ? primary : alternate
      const published = postsByThread.get(target.threadId) ?? postsByThread.get(primary.threadId)
      const posts = stage.startsWith('ticket-') || stage === 'reuse-membership' ? published
        : stage === 'reuse' ? published.slice(0, 1) : [published[number % published.length]]
      const activeCredential = stage === 'ticket-quote' ? credentials.writer.credential.id
        : stage === 'ticket-read' ? credentials.reader.credential.id : credentialId
      const grant = grantsByThread.get(target.threadId) ?? grantsByThread.get(primary.threadId)
      for (const side of ['api', 'agent']) {
        groups[stage].push(describeAttempt({ row, number, stage, arm, side, target, posts, grant,
          control: controllingComments.get(target.ticketId), witness: f.cy, credentialId: activeCredential }))
      }
    }
  }
  const stageOrder = quoteOnly ? ['quote'] : ['initial', 'withdrawn', 'membership', 'reuse', 'reuse-membership',
    'quote', 'ticket-quote', 'ticket-read']
  const attempts = stageOrder.flatMap(stage => groups[stage].map(({ metadata }) => metadata))
  assert.equal(attempts.length, quoteOnly ? 8 : 56)
  const calibration = { attempt: randomUUID(), ...comparison.calibration,
    apiRead: randomUUID(), pairedRead: randomUUID(), apiReply: randomUUID(), pairedReply: randomUUID() }
  const fixture = { ...f.selected, principalId: f.cy, userIds: [f.ada, f.cy, f.fernSponsor],
    credentialIds: [credentialId, ...Object.values(credentials).map(item => item.credential.id)], targets }
  const inputStages = { initial: 'reuse', withdrawn: 'reuse-membership' }
  const phases = ['matrix-preflight', 'matrix-post-calibration', ...stageOrder.flatMap(stage => [
    ...['pre', 'post'].flatMap(direction => groups[stage].map(({ metadata }) => 'matrix-' + direction + '-' + metadata.attempt)),
    ...(inputStages[stage] ? ['matrix-input-' + inputStages[stage]] : [])]),
    'matrix-complete']
  const plan = { sourceRevision: process.env.NESSIE_WEEKLY_PRODUCT_REVISION,
    inventorySha256: process.env.NESSIE_WEEKLY_INVENTORY_SHA256, database, role: 'weekly_observer_recipient',
    fixture, calibration, attempts, phases, syntheticClassifierOutcome: 'no_action' }
  await readyPlan(plan)
  client.retainResponses([calibration.attempt, calibration.apiRead, calibration.pairedRead,
    calibration.apiReply, calibration.pairedReply, ...attempts.map(row => row.attempt),
    ...attempts.flatMap(row => (row.sourceAttempts ?? []).map(source => source.attempt))])
  const checkpoint = (phase, evidence) => awaitWeeklyObserver('matrix-' + phase, fixture, evidence)
  await checkpoint('preflight', { attempts })
  t.diagnostic(JSON.stringify({ matrixPlan: plan }))
  const physical = await startWeeklyRecipientCalibration(t, calibration.threadId)
  const fire = await client.request('POST', '/api/v1/workflows/triggers/' + calibration.triggerId + '/fire',
    { dedupeKey: calibration.attempt, prompt: 'Run the synthetic weekly observer calibration.' },
    { attempt: calibration.attempt })
  assert.equal(fire.receipt.status, 202, JSON.stringify(fire.data))
  const { runId } = fire.data.data
  assert.ok(runId)
  const known = await physical.observe(runId)
  const calibrationRows = await observer.messages(calibration.threadId)
  const calibrationPost = calibrationRows.find(row => row.content === known.marker)
  assert.ok(calibrationPost)
  const calibrationPath = threadPath(calibration.threadId)
  const apiRead = await client.request('GET', calibrationPath + '/' + calibrationPost.id, undefined,
    { attempt: calibration.apiRead })
  assert.equal(apiRead.receipt.status, 200)
  assert.equal(apiRead.data.data.message.content, known.marker)
  const pairedRead = await client.call(readChannel, { threadId: calibration.threadId }, { attempt: calibration.pairedRead })
  assert.equal(pairedRead.data.messages.find(row => row.id === calibrationPost.id)?.content, known.marker)
  const checkedQuote = { rootMessageId: calibrationPost.id, content: 'Synthetic observer calibration quote.' }
  const apiReply = await client.request('POST', calibrationPath, checkedQuote, { attempt: calibration.apiReply })
  assert.equal(apiReply.receipt.status, 201)
  const pairedReply = await client.call(writeChannel, { threadId: calibration.threadId, ...checkedQuote },
    { attempt: calibration.pairedReply })
  assert.equal(pairedReply.receipt.isError, false)
  const afterCalibration = await observer.messages(calibration.threadId)
  for (const id of [apiReply.data.data.message.id, pairedReply.data.messageId]) {
    const stored = afterCalibration.find(row => row.id === id)
    assert.equal(stored?.content, checkedQuote.content)
    assert.equal(stored?.userId, f.cy)
    assert.equal(stored?.rootMessageId, calibrationPost.id)
  }
  const calibrationQueue = await Promise.all([apiReply.data.data.message.id, pairedReply.data.messageId]
    .map((id, index) => physical.settleQuote(id, [apiReply, pairedReply][index].receipt.actionRequestId)))
  assert.ok(calibrationQueue.every(item => item.status === 'done'), JSON.stringify(calibrationQueue))
  const calibrationEvidence = { ...known, calibrationQueue, attempt: calibration.attempt, runId,
    requestId: fire.receipt.actionRequestId, receipt: fire.receipt,
    apiRead: apiRead.receipt, pairedRead: pairedRead.receipt, apiReply: apiReply.receipt, pairedReply: pairedReply.receipt,
    postId: calibrationPost.id, allowedResultDigest: sha(known.marker), allowedEffectDigest: sha(checkedQuote.content) }
  await checkpoint('post-calibration', calibrationEvidence)
  t.diagnostic(JSON.stringify({ calibration: calibrationEvidence }))

  const leave = async (target, userId) => {
    const result = await client.request('DELETE', '/api/v1/messaging/channels/' + target.channelId + '/members/' + userId, undefined, { userId })
    assert.equal(result.receipt.status, 204, JSON.stringify(result.data))
  }
  const beforeRuns = await Promise.all(targets.map(target => observer.runIds(target.threadId)))
  let active = 0
  let peak = 0
  let wirePeak = 0
  const run = async item => {
    active += 1
    peak = Math.max(peak, active)
    try {
      const receipt = await runAttempt(client, observer, item, credentials, f.cy)
      if (!item.ticket && !item.read && receipt.effectId) {
        receipt.orchestration = await physical.settleQuote(receipt.effectId, receipt.requestId)
      }
      return receipt
    } finally { active -= 1 }
  }
  if (quoteOnly) for (const target of publications) await consent(target, false)
  let failedOrchestration = false
  for (const stage of stageOrder) {
    if (stage === 'withdrawn') for (const target of publications) await consent(target, false)
    if (stage === 'membership') {
      await leave(primary, f.fernSponsor)
      await leave(comparison.departing, f.cy)
    }
    if (stage === 'ticket-read') {
      for (const program of [credentials.writer, credentials.alternateWriter]) {
        const revoke = await client.request('POST', '/api/v1/integrations/mcp/agent-access/credentials/' + program.credential.id + '/revoke')
        assert.equal(revoke.receipt.status, 200)
        assert.equal(revoke.data.data.revoked, true)
      }
    }
    if (stage.startsWith('ticket-')) {
      for (const post of postsByThread.get(primary.threadId)) {
        const direct = await client.request('GET', threadPath(primary.threadId) + '/' + post.id)
        const paired = await client.call(readChannel, { threadId: primary.threadId }, {
          token: (stage === 'ticket-quote' ? credentials.writer : credentials.reader).token,
        })
        assert.equal(direct.data.data.message.content, post.content)
        assert.equal(paired.data.messages.find(row => row.id === post.id)?.content, post.content)
      }
    }
    const stageAttempts = groups[stage]
    for (const item of stageAttempts) {
      const { metadata } = item
      if (metadata.arm === 'deny') {
        const path = item.ticket ? ticketPath(item.target.ticketId)
          : threadPath(item.target.threadId) + '/' + item.posts[0].id
        const existence = await client.request('GET', path, undefined, asAda)
        assert.equal(existence.receipt.status, 200)
        if (item.ticket) assert.ok(existence.data.data.comments.some(comment => comment.id === item.control.id))
        else assert.equal(existence.data.data.message.content, item.posts[0].content)
      }
      await checkpoint('pre-' + metadata.attempt, { attempt: metadata.attempt })
    }
    const lanes = new Map()
    const observations = await Promise.all(stageAttempts.map(item => {
      if (item.read) return run(item)
      const lane = item.metadata.targetId
      const operation = (lanes.get(lane) ?? Promise.resolve()).then(() => run(item))
      lanes.set(lane, operation)
      return operation
    }))
    for (const receipt of observations) {
      if (receipt.orchestration && receipt.orchestration.status !== 'done') failedOrchestration = true
      wirePeak = Math.max(wirePeak, receipt.receipt.concurrentAtIngress)
      await checkpoint('post-' + receipt.attempt, receipt)
      t.diagnostic(JSON.stringify({ matrixReceipt: receipt }))
    }
    for (const item of stageAttempts.filter(item => item.metadata.arm === 'deny' && !item.read)) {
      const state = item.ticket ? await observer.comments(item.target.ticketId) : await observer.messages(item.target.threadId)
      assert.ok(!state.some(row => (row.content ?? row.body) === item.value && row.userId === f.cy))
    }
    const reuseStage = inputStages[stage]
    if (reuseStage) await checkpoint('input-' + reuseStage, { receipts: await collectReuseInputs(client, groups[reuseStage]) })
  }
  const afterRuns = await Promise.all(targets.map(target => observer.runIds(target.threadId)))
  assert.ok(peak <= 8 && wirePeak >= 1)
  const complete = { attempts: attempts.length, candidateKeys: rows.length, clientPeakConcurrency: peak, wirePeakConcurrency: wirePeak,
    physicalStarts: physical.frames, beforeRuns, afterRuns }
  await checkpoint('complete', complete)
  t.diagnostic(JSON.stringify({ matrixComplete: complete }))
  assert.equal(failedOrchestration, false)
  assert.deepEqual(afterRuns, beforeRuns)
  assert.equal(physical.frames.length, 1)
}
