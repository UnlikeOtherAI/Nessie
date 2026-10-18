import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterIdentityError } from '@nessie/team-admin'
import { readRequestTeamName } from '../src/services/request-team-name.js'

const actor: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: 'person' },
  tenant: { organizationId: 'organization', teamId: 'selected-team' },
  actionContext: { requestId: 'team-name-read' },
}
const database = (bound: boolean, read = () => {}) => ({ team: { findFirst: async () => {
  read()
  return { name: 'Stored local name', externalOrgId: bound ? 'uoa-org' : null,
    externalTeamId: bound ? 'uoa-team' : null,
    project: { organization: { externalOrgId: bound ? 'uoa-org' : null } } }
} } }) as unknown as PrismaClient

test('a team name outside the selected team is refused before reading any data', async () => {
  let reads = 0
  await assert.rejects(readRequestTeamName(database(false, () => { reads += 1 }), actor, 'another-team', {}),
    UoaRosterIdentityError)
  assert.equal(reads, 0)
})

test('a bound team never returns a retained local name without its original exact-team proof', async () => {
  await assert.rejects(readRequestTeamName(database(true), actor, 'selected-team', {}), UoaRosterIdentityError)
  await assert.rejects(readRequestTeamName(database(true), { ...actor, actionContext: {
    ...actor.actionContext, uoaIdentity: { subject: 'subject', organizationId: 'uoa-org',
      teamId: 'sibling-uoa-team', tokenVersion: 0 },
  } }, 'selected-team', {}), UoaRosterIdentityError)
})

test('an unbound installation reads its own name and refuses a UOA credential as local authority', async () => {
  assert.equal(await readRequestTeamName(database(false), actor, 'selected-team', {}), 'Stored local name')
  await assert.rejects(readRequestTeamName(database(false), { ...actor, actionContext: {
    ...actor.actionContext, uoaIdentity: { subject: 'subject', organizationId: 'uoa-org',
      teamId: 'uoa-team', tokenVersion: 0 },
  } }, 'selected-team', {}), UoaRosterIdentityError)
})
