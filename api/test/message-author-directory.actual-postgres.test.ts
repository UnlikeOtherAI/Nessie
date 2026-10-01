import assert from 'node:assert/strict'
import test from 'node:test'

import { readMessageAuthors } from '../src/services/message-authors.js'
import { ensureSharedChannelRootInTransaction, messageInclude, validateChannelLabel } from '@nessie/team-admin'
import { findOrCreateDmChannel } from '../src/services/channel-dms.js'
import { createOriginalVoiceFixture } from './original-voice-fixture.js'

test('message sender presentation uses the live original-Team roster and rejects source retirement', async (t) => {
  const f = await createOriginalVoiceFixture()
  const settings = f.settings
  assert.ok(settings)
  const values = { UOA_DOMAIN: settings.sourceDomain, UOA_BASE_URL: settings.authBaseUrl,
    UOA_CONFIG_URL: settings.configUrl, UOA_CONFIG_JWT_KID: settings.kid,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(settings.privateKeyPem).toString('base64'),
    UOA_CLIENT_SECRET: settings.clientSecret }
  const previous = new Map(Object.keys(values).map((name) => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) process.env[name] = value
  try {
    const message = await f.run(async () => {
      const channel = await f.prisma.channel.create({ data: { organizationId: f.org.id,
        teamId: f.owner.team.id, projectId: f.owner.project.id,
        ...validateChannelLabel('Original sender'), type: 'standard' } })
      const thread = await f.prisma.thread.create({ data: { channelId: channel.id, organizationId: f.org.id,
        teamId: f.owner.team.id } })
      return f.prisma.message.create({ data: { organizationId: f.org.id, teamId: f.owner.team.id,
        threadId: thread.id, role: 'user', userId: f.owner.user.id, content: 'Original sender message' },
      include: messageInclude })
    })
    let reads = 0
    const directoryDependencies = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async () => {
      reads++
      return Response.json({ data: [{ subject: f.owner.user.uoaSub, teamId: f.owner.team.externalTeamId,
        status: 'ACTIVE', teamRole: 'member', identity: { displayName: 'Live original sender' } }] })
    } }
    await t.test('restricted message include never joins a stored SSO profile', async () => {
      const loaded = await f.run(() => f.prisma.message.findUniqueOrThrow({
        where: { id: message.id }, include: messageInclude }))
      assert.equal('user' in loaded, false)
      await assert.rejects(f.run(() => f.prisma.user.findUnique({ where: { id: f.owner.user.id },
        select: { displayName: true, email: true } })))
      assert.deepEqual(await f.run(() => readMessageAuthors([loaded], directoryDependencies)),
        new Map([[f.owner.user.id, { id: f.owner.user.id, displayName: 'Live original sender' }]]))
      assert.equal((await f.fixture.user.findUniqueOrThrow({ where: { id: f.owner.user.id } })).displayName, null)
    })
    await t.test('a message from another Team is refused before any roster request', async () => {
      const before = reads
      await assert.rejects(f.run(() => readMessageAuthors([{ ...message, teamId: f.sibling.team.id }],
        directoryDependencies)))
      assert.equal(reads, before)
    })
    await t.test('retirement during the roster await cannot borrow the same person’s replacement session', async () => {
      const retiringDirectory = { ...directoryDependencies, fetchImpl: async () => {
        await f.offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.owner.sid])
        return directoryDependencies.fetchImpl()
      } }
      await assert.rejects(f.run(() => readMessageAuthors([message], retiringDirectory)))
      assert.deepEqual(await f.run(() => readMessageAuthors([message], directoryDependencies), f.replacement),
        new Map([[f.owner.user.id, { id: f.owner.user.id, displayName: 'Live original sender' }]]))
    })
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await f.close()
  }
})

test('direct-message recipients come from the genuine current-Team directory, never local SSO membership', async () => {
  const f = await createOriginalVoiceFixture(true)
  try {
    await f.run(() => f.prisma.$transaction((tx) => ensureSharedChannelRootInTransaction(tx, f.org.id)))
    const input = { organizationId: f.org.id, teamId: f.owner.team.id,
      currentUserId: f.owner.user.id, targetUserId: f.peer.user.id }
    const own = await f.run(() => findOrCreateDmChannel(f.prisma, input))
    assert.ok(own)
    assert.equal(own.teamId, f.owner.team.id)
    assert.equal(await f.run(() => findOrCreateDmChannel(f.prisma,
      { ...input, targetUserId: f.sibling.user.id })), null)
    assert.equal(await f.run(() => findOrCreateDmChannel(f.prisma,
      { ...input, teamId: f.sibling.team.id })), null)
  } finally { await f.close() }
})
