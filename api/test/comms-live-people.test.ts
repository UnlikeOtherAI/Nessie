import assert from 'node:assert/strict'
import test from 'node:test'

import { UoaRosterUnavailableError, type LiveTeamPersonWithName } from '@nessie/team-admin'

import { loadCommsTeamPeople } from '../src/services/comms/live-people.js'
import { contactRecordLinkView, loadContactLinkerNames, loadContactRecords } from '../src/services/comms/contacts/read.js'
import { crmRecord } from './comms-contacts-fixture.js'
import { actor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Clients human labels use the current exact-team roster and propagate outages', async () => {
  await withFixture(async (fixture) => {
    const identity = {
      organizationId: 'uoa-org-current', subject: 'subject-current', teamId: 'uoa-team-current', tokenVersion: 8,
    }
    const currentActor = {
      ...actor(fixture.organizationId, fixture.memberId, fixture.teamId),
      actionContext: { requestId: 'clients-live-labels', uoaIdentity: identity },
    }
    const calls: string[] = []
    const person: LiveTeamPersonWithName = {
      userId: fixture.outsiderId, displayName: 'Current UOA name', email: null,
      avatarImageUrl: null, orgRole: null, teamRole: null,
    }
    const linker: LiveTeamPersonWithName = {
      ...person, userId: fixture.memberId, displayName: 'Current UOA linker',
    }
    const people = await loadCommsTeamPeople(fixture.prisma, currentActor,
      [fixture.teamId, 'another-team', fixture.teamId], async (_prisma, input) => {
        calls.push(`${input.teamId}:${input.userId}:${input.uoaIdentity?.subject}`)
        return input.teamId === fixture.teamId ? [person] : []
      })

    assert.deepEqual(calls, [
      `${fixture.teamId}:${fixture.memberId}:subject-current`,
      `another-team:${fixture.memberId}:subject-current`,
    ])
    assert.equal(people.get(fixture.teamId)?.get(fixture.outsiderId)?.displayName, 'Current UOA name')
    assert.equal(people.get('another-team')?.has(fixture.outsiderId), false,
      'one team cannot lend its live label to another team')

    const linkerNames = await loadContactLinkerNames({ prisma: fixture.prisma,
      readTeamPeople: async (_prisma, input) => {
        assert.deepEqual(input, {
          organizationId: fixture.organizationId, teamId: fixture.teamId,
          userId: fixture.memberId, uoaIdentity: identity,
        })
        return [linker]
      } }, currentActor, fixture.teamId)
    assert.equal(linkerNames.get(fixture.memberId), 'Current UOA linker')

    const contact = await fixture.prisma.commsContact.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId,
    } })
    const authority = await fixture.prisma.commsCrmAuthority.create({ data: {
      organizationId: fixture.organizationId, teamId: fixture.teamId,
      provider: 'deepcrm', connectionRef: 'live-label-reader',
    } })
    await fixture.prisma.commsContactRecordLink.create({ data: {
      contactId: contact.id, authorityId: authority.id, providerRecordId: 'live-record',
      recordType: 'contacts', source: 'manual', linkedByUserId: fixture.memberId,
    } })
    const linkedRecords = await loadContactRecords({
      prisma: fixture.prisma,
      records: { read: async () => new Map([['live-record', {
        status: 'ready' as const,
        record: crmRecord('deepcrm', 'live-record', { displayName: 'CRM record' }),
      }]]) },
      readTeamPeople: async (_prisma, input) => {
        assert.equal(input.teamId, fixture.teamId)
        return [linker]
      },
    }, currentActor, [contact.id])
    const linked = linkedRecords.get(contact.id)
    assert.ok(linked)
    const view = contactRecordLinkView(linked, linkerNames)
    assert.equal(view.status, 'ready')
    if (view.status === 'ready') assert.deepEqual(view.linkedBy, {
      userId: fixture.memberId, label: 'Current UOA linker',
    })

    await assert.rejects(
      loadContactLinkerNames({ prisma: fixture.prisma, readTeamPeople: async () => {
        throw new UoaRosterUnavailableError('The current roster is unavailable')
      } }, currentActor, fixture.teamId),
      UoaRosterUnavailableError,
    )
  })
})
