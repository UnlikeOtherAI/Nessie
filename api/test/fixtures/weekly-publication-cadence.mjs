import assert from 'node:assert/strict'

// Capture what happens to the existing member-owned grant when its owner tries
// to edit the schedule in the Trigger editor.
export async function checkOwnerCadenceEdit({ t, f, db, observer, grant, fire, request, endpoint, client }) {
  const { triggerId, destination, firstWednesday, secondWednesday } = f
  const messages = () => observer.messages(destination.threadId)
  const commits = () => observer.publicationCommits(destination.threadId)
  const delivery = at => db.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey: `scheduled:${triggerId}:${at.toISOString()}` } },
    select: { id: true, dedupeKey: true, status: true, result: true },
  })
  const before = await request('GET', endpoint)
  assert.equal(before.authorized, true)
  assert.deepEqual(before.cadence, f.schedule)
  assert.equal(before.channelId, destination.channelId)
  const firstEffects = await fire(firstWednesday)
  assert.deepEqual(firstEffects, { reads: 1, writes: 1 })
  const first = await delivery(firstWednesday)
  const [publication] = await commits()
  assert.equal(first.status, 'delivered')
  assert.deepEqual(first.result, { projectionGrantId: grant.id, messageId: publication.id })
  const retained = await messages()
  assert.deepEqual(retained.map(({ id, content }) => ({ id, content })), [{ id: publication.id, content: '17' }])

  const proposedCadence = { ...f.schedule, cron: '0 10 * * 3' }
  const edit = await client.request('PUT', '/api/v1/workflows/triggers/' + triggerId, { config: proposedCadence }, { userId: f.ada })
  t.diagnostic(JSON.stringify({ proposedCadence, edit: edit.receipt, error: edit.data.error }))
  assert.equal(edit.receipt.status, 403, 'If saving succeeds, verify the new schedule before and after renewed consent')
  assert.equal(edit.data.error.code, 'FORBIDDEN')
  assert.equal(edit.data.error.message, 'Owner or admin access required')
  const after = await request('GET', endpoint)
  assert.deepEqual(after, before)
  assert.deepEqual(await messages(), retained)

  const secondEffects = await fire(secondWednesday)
  assert.deepEqual(secondEffects, { reads: 1, writes: 1 })
  const second = await delivery(secondWednesday)
  assert.equal(second.status, 'delivered')
  assert.deepEqual(second.result, { projectionGrantId: grant.id, messageId: second.result.messageId })
  const posts = await messages()
  assert.equal(posts.length, 2)
  assert.deepEqual(posts.find(row => row.id === publication.id), retained[0])
  assert.equal(posts.find(row => row.id === second.result.messageId)?.content, '29')
  assert.deepEqual((await commits()).find(row => row.id === publication.id), publication)
  t.diagnostic(JSON.stringify({ owner: f.ada, sessionId: await client.sessionId(f.ada), triggerId, destination,
    grant, before, after, first, firstEffects, second, secondEffects, publication, posts }))
}
