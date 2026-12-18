import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { guestRosterSubjects, guestsOutsideProject } from '@nessie/team-admin'

import { guestTeam } from './guest-team-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * Whom a guest sees among the team's people (docs/standards/project-guests.md):
 * those in their projects, in the rooms they can open there, and in their
 * direct messages. UnlikeOtherAI is then asked for those people alone.
 */
dbTest('a guest sees the people they work with, and a member the whole team', async t => {
  const team = await guestTeam(t)
  const { prisma, teamId, inside, closedRoom, guest, owner, colleague } = team
  const subjects = new Map<string, string>()
  for (const id of [guest, owner, colleague]) {
    const uoaSub = `subject-${randomUUID()}`
    await prisma.user.update({ where: { id }, data: { uoaSub } })
    subjects.set(id, uoaSub)
  }
  const seenBy = (userId: string) => guestRosterSubjects(prisma, { teamId, subject: subjects.get(userId) })
  const people = (...ids: string[]) => ids.map((id) => subjects.get(id)!).sort()

  assert.deepEqual(await seenBy(guest), people(guest, owner))
  // Null is "nobody is left out": a member's people are the whole team.
  assert.equal(await seenBy(colleague), null)
  assert.equal(await guestRosterSubjects(prisma, { teamId, subject: undefined }), null)

  // A colleague in a private room of the guest's project stays unseen until they share an open one.
  assert.equal(await prisma.channelMember.count({ where: { channelId: closedRoom.channelId, userId: colleague } }), 1)
  await prisma.channelMember.create({ data: { channelId: inside.channelId, userId: colleague } })
  assert.deepEqual(await seenBy(guest), people(guest, owner, colleague))

  // And nobody offers a guest for work in a project they are not in.
  assert.deepEqual([...await guestsOutsideProject(prisma, { teamId, projectId: team.outside.projectId })], [guest])
  assert.deepEqual([...await guestsOutsideProject(prisma, { teamId, projectId: inside.projectId })], [])
})
