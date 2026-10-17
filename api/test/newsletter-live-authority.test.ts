import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  UoaRosterIdentityError,
  UoaRosterUnavailableError,
  type LiveTeamPeopleInput,
  type LiveTeamPeoplePrisma,
  type LiveTeamPersonWithName,
} from '@nessie/team-admin'

import { newsletterTestRecipientAddress } from '../src/services/comms/newsletter/test-send.js'
import { resolveNewsletterTeamLabel } from '../src/services/comms/newsletter/send-context.js'
import { actorFor, UOA_IDENTITY } from './comms-contacts-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('newsletter test sends only to the request actor current team email', async (t) => {
  const prisma = new PrismaClient()
  t.after(() => prisma.$disconnect())
  const organizationId = 'newsletter-org-local'
  const teamId = 'newsletter-team-local'
  const userId = 'newsletter-actor'
  const actor = actorFor(organizationId, userId, UOA_IDENTITY)
  const reads: unknown[] = []
  const person: LiveTeamPersonWithName = {
    userId, displayName: 'Current UOA name', email: 'Person@Example.test', avatarImageUrl: null,
    orgRole: null, teamRole: 'member',
  }
  const other: LiveTeamPersonWithName = {
    ...person, userId: 'another-user', email: 'other@example.test',
  }
  const readTeamPeople = async (_client: LiveTeamPeoplePrisma, input: LiveTeamPeopleInput) => {
    reads.push(input)
    return [person, other]
  }
  const recipient = await newsletterTestRecipientAddress(
    { prisma, readTeamPeople }, actor, { organizationId, teamId, userId },
  )

  assert.equal(recipient, 'person@example.test')
  assert.deepEqual(reads, [{ organizationId, teamId, userId, uoaIdentity: UOA_IDENTITY }])
  await assert.rejects(newsletterTestRecipientAddress({
    prisma, readTeamPeople: async () => { throw new UoaRosterUnavailableError('temporary outage') },
  }, actor, { organizationId, teamId, userId }), UoaRosterUnavailableError)
  assert.equal(await newsletterTestRecipientAddress({
    prisma, readTeamPeople: async () => [other],
  }, actor, { organizationId, teamId, userId }), null)
})

test('newsletter bound footer uses only the selected UOA team label', async () => {
  const actor = actorFor('local-org', 'actor', UOA_IDENTITY)
  const team = {
    name: null,
    externalOrgId: UOA_IDENTITY.organizationId,
    externalTeamId: UOA_IDENTITY.teamId,
    project: { organization: { externalOrgId: UOA_IDENTITY.organizationId } },
  }
  const reads: unknown[] = []
  const label = await resolveNewsletterTeamLabel(team, actor, async (binding) => {
    reads.push(binding)
    return 'Live team label'
  })

  assert.equal(label, 'Live team label')
  assert.deepEqual(reads, [{
    externalOrgId: UOA_IDENTITY.organizationId, externalTeamId: UOA_IDENTITY.teamId,
  }])
  await assert.rejects(resolveNewsletterTeamLabel(team, actorFor('local-org', 'actor'), async () => {
    throw new Error('The wrong team must not trigger a lookup')
  }), UoaRosterIdentityError)
})
