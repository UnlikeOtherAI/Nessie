import assert from 'node:assert/strict'

import { addMemberToChannel } from '../src/services/channel-members.js'
import { deleteChannel, listChannelsForUser, setChannelArchived, updateChannel } from '../src/services/channels.js'
import { actorFor, channelId, creatorUserId, dbTest, isChannelMember, manageInput, orgAdminUserId, orgId, outsiderUserId, publicChannelId, targetUserId, teamId, withDb } from './channel-authority-fixture.js'

// ─── Deleting is a soft delete ──────────────────────────────────────────────

dbTest('a member deletes a channel: it is kept, hidden, and nothing changes it again', async () => {
  await withDb(async (prisma) => {
    const deleted = await deleteChannel(prisma, manageInput(publicChannelId, creatorUserId))
    assert.deepEqual(deleted, { id: publicChannelId })

    const row = await prisma.channel.findUniqueOrThrow({ where: { id: publicChannelId } })
    assert.notEqual(row.deletedAt, null)
    assert.notEqual(row.archivedAt, null)
    assert.equal(await isChannelMember(prisma, publicChannelId, creatorUserId), true, 'members are kept')

    for (const includeArchived of [false, true]) {
      const listed = await listChannelsForUser(
        prisma, creatorUserId, orgId, { selectedTeamId: teamId }, includeArchived,
      )
      assert.equal(listed.some((channel) => channel.id === publicChannelId), false)
    }
    assert.equal(
      await setChannelArchived(prisma, {
        ...manageInput(publicChannelId, creatorUserId), archived: false,
      }),
      null,
      'a deleted channel cannot be unarchived back into view',
    )
    assert.equal(
      await updateChannel(prisma, { ...manageInput(publicChannelId, orgAdminUserId), isOrganizationAdmin: true, topic: 'x' }),
      null,
    )
    assert.deepEqual(
      await addMemberToChannel(prisma, actorFor(creatorUserId), { channelId: publicChannelId, userId: targetUserId }),
      { kind: 'channel_not_found' },
    )
  })
})

dbTest('an outsider cannot delete a protected channel they cannot see', async () => {
  await withDb(async (prisma) => {
    assert.equal(await deleteChannel(prisma, manageInput(channelId, outsiderUserId)), null)
    const row = await prisma.channel.findUniqueOrThrow({ where: { id: channelId } })
    assert.equal(row.deletedAt, null)
  })
})

// The admin arm of the same question, and the reversal again: deleting a room
// is management, so an organisation admin reaches a protected one they never
// joined. Kept apart from the refusal above so neither can be weakened by
// accident while the other still passes.
dbTest('an organisation admin deletes a protected channel they are not in', async () => {
  await withDb(async (prisma) => {
    assert.notEqual(
      await deleteChannel(prisma, { ...manageInput(channelId, orgAdminUserId), isOrganizationAdmin: true }),
      null,
    )
    const row = await prisma.channel.findUniqueOrThrow({ where: { id: channelId } })
    assert.notEqual(row.deletedAt, null)
  })
})
