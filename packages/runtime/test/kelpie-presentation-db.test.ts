import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { PERSON_MESSAGE_AUTHORSHIP } from '@nessie/schemas'
import { claimKelpieConnection, revokeKelpieDevice, createKelpiePresentation, pendingKelpiePresentations,
  completeKelpiePresentation, readKelpiePresentation } from '../src/kelpie.js'
import { kelpieFixture } from './kelpie-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const fixture = async (t: Parameters<typeof kelpieFixture>[0]) => {
  const f = await kelpieFixture(t)
  const clientId = randomUUID()
  const message = await f.prisma.message.create({ data: { threadId: f.thread.id, userId: f.user.id, role: 'user',
    content: 'Show me', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, nativeBrowserClientId: clientId } } })
  const tool = await f.prisma.toolCall.create({ data: { runId: f.run.id, agentId: f.agent.id,
    toolName: 'kelpie_browsers', inputSummary: '', startedAt: new Date() } })
  const input = { owner: f.owner, requesterUserId: f.user.id, organizationId: f.org.id, teamId: f.team.id,
    threadId: f.thread.id, messageId: message.id, runId: f.run.id, toolCallId: tool.id }
  const presentation = await createKelpiePresentation(f.prisma, input)
  return { ...f, clientId, message, input, ...presentation }
}

dbTest('presentation pins the original document and replays without extending its deadline', async t => {
  const f = await fixture(t)
  const replay = await createKelpiePresentation(f.prisma, f.input)
  assert.deepEqual(replay.request, f.request)
  assert.deepEqual((await pendingKelpiePresentations(f.prisma, f.scope)).map(r => r.id), [f.request.id])
  for (const scope of [{ ...f.scope, clientId: randomUUID() }, { ...f.scope, threadId: randomUUID() },
    { ...f.scope, requesterUserId: randomUUID() }, { ...f.scope, teamId: randomUUID() },
    { ...f.scope, organizationId: randomUUID() }, { ...f.scope, owner: { ...f.owner, subject: randomUUID() } }]) {
    assert.deepEqual(await pendingKelpiePresentations(f.prisma, scope), [])
    assert.equal(await completeKelpiePresentation(f.prisma, scope, f.request.id, null), false)
  }
})

dbTest('only a matching live canonical gateway can acknowledge presentation readiness', async t => {
  const f = await fixture(t)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, randomUUID()), false)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, f.hello.installationId), false)
  const live = await claimKelpieConnection(f.prisma, f.owner, { ...f.hello, capabilities: ['browser.control.v1'] })
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, f.hello.installationId), true)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, f.hello.installationId), true)
  assert.equal((await readKelpiePresentation(f.prisma, f.scope, f.request.id))?.device_id, live.deviceId)
  assert.deepEqual(await pendingKelpiePresentations(f.prisma, f.scope), [])
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, null), false)
})

dbTest('revoked installations, tool denial, cancellation and expiry cannot revive a request', async t => {
  const f = await fixture(t)
  await claimKelpieConnection(f.prisma, f.owner, { ...f.hello, capabilities: ['browser.control.v1'] })
  await revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, f.hello.installationId), false)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { toolPolicy: { kelpie_browsers: false } } })
  assert.deepEqual(await pendingKelpiePresentations(f.prisma, f.scope), [])
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, null), false)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { toolPolicy: {} } })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: new Date() } })
  assert.deepEqual(await pendingKelpiePresentations(f.prisma, f.scope), [])
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, null), false)
  await f.prisma.run.update({ where: { id: f.run.id }, data: { cancelRequestedAt: null } })
  await f.prisma.$executeRaw(Prisma.sql`UPDATE kelpie_presentations SET expires_at = now() - interval '1 second'
    WHERE tool_call_id = ${f.request.id}::uuid`)
  assert.equal(await readKelpiePresentation(f.prisma, f.scope, f.request.id), null)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, null), false)
  await assert.rejects(createKelpiePresentation(f.prisma, f.input), /no longer active/)
})

dbTest('failed presentation is terminal and cannot acquire another ready device', async t => {
  const f = await fixture(t)
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, null), true)
  await claimKelpieConnection(f.prisma, f.owner, { ...f.hello, capabilities: ['browser.control.v1'] })
  assert.equal(await completeKelpiePresentation(f.prisma, f.scope, f.request.id, f.hello.installationId), false)
  assert.equal((await readKelpiePresentation(f.prisma, f.scope, f.request.id))?.status, 'failed')
  await f.prisma.message.update({ where: { id: f.message.id },
    data: { metadata: { nativeBrowserClientId: f.clientId } } })
  await assert.rejects(createKelpiePresentation(f.prisma, f.input), /no built-in Browser/)
})
