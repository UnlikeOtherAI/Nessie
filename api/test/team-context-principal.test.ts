import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { resolveUoaTeamContext } from '../src/services/team-context.js'
import { identityFor, makeFake, team } from './support/team-context-fixture.js'
import { ensureTeamPrincipal } from '../src/services/team-principal.js'
import { materializeUoaTeamSwitch } from '../src/services/uoa-team-switch.js'

test('a UOA login resolves the principal by subject even after an email change', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const first = await resolveUoaTeamContext(
    client,
    identityFor('old@x.com', team('ws-eng'), 'uoa-sub-stable'),
  )
  // UOA renamed the address; the stable subject still finds the same person.
  const second = await resolveUoaTeamContext(
    client,
    identityFor('renamed@x.com', team('ws-eng'), 'uoa-sub-stable'),
  )

  assert.ok(first && second)
  assert.equal(second!.userId, first!.userId)
  assert.equal(state.users.length, 1)
})

test('a UOA subject keeps an existing unbound email principal separate', async () => {
  const { client, state } = makeFake({ organizationId: randomUUID(), withDefaultTeam: true })
  const user = { id: randomUUID(), email: 'legacy@x.com', uoaSub: null,
    displayName: 'Legacy', avatarUrl: null }
  state.users.push(user)
  const bound = await resolveUoaTeamContext(client,
    identityFor(user.email, team('ws-eng'), 'new-uoa-subject'))
  assert.ok(bound)
  assert.notEqual(bound.userId, user.id)
  assert.equal(state.users[0]?.uoaSub, null)
  assert.equal(state.users.length, 2)
  assert.equal(state.users[1]?.email, null)
})

test('matching email attributes never merge two distinct verified UOA subjects', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const bound = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-original'),
  )
  assert.ok(bound)
  const membershipCount = state.teamMembers.length

  const second = await resolveUoaTeamContext(
      client,
      identityFor('a@x.com', team('ws-eng'), 'uoa-sub-impostor'),
  )
  assert.ok(second)
  assert.notEqual(second.userId, bound.userId)
  assert.equal(state.users.length, 2)
  assert.ok(state.users.every(user => user.email === null))
  assert.equal(state.users[0]?.uoaSub, 'uoa-sub-original')
  assert.equal(state.teamMembers.length, membershipCount)
})

test('local sign-in stays in its unbound organisation and cannot enter the UOA organisation', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  const uoaCtx = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-1'),
  )
  assert.ok(uoaCtx)
  const membersBefore = state.teamMembers.length
  const local = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))
  assert.ok(local)
  assert.notEqual(local.userId, uoaCtx.userId)
  assert.equal(local.organizationId, orgId)
  // The transaction boundary repeats the guard even when the early lookup
  // was bypassed or a UOA adoption won the race for the email lock.
  await assert.rejects(ensureTeamPrincipal(client, {
    email: 'a@x.com',
    claims: {},
    channelId: null,
    organizationId: uoaCtx.organizationId,
    projectId: uoaCtx.projectId,
    teamId: uoaCtx.teamId,
    teamRole: 'member',
  }), { name: 'UoaSubjectConflictError' })
  assert.equal(state.users[0]?.uoaSub, 'uoa-sub-1')
  assert.equal(state.users.length, 2)
  assert.equal(state.teamMembers.length, membersBefore + 1)

  const fresh = await resolveUoaTeamContext(client, identityFor('fresh@x.com', undefined))
  assert.ok(fresh)
  assert.equal(state.users.find((u) => u.email === 'fresh@x.com')?.uoaSub, null)
})

test('team switch materialization refuses a user bound to a different subject', async () => {
  const orgId = randomUUID()
  const { client } = makeFake({ organizationId: orgId })
  const source = await resolveUoaTeamContext(
    client,
    identityFor('switcher@x.com', team('ws-source', 'member'), 'uoa-sub-real'),
  )
  assert.ok(source)

  await assert.rejects(
    materializeUoaTeamSwitch(client, {
      identity: {
        displayName: 'Switching Admin',
        email: 'switcher@x.com',
        externalSubject: 'uoa-sub-other',
        uoaTokenVersion: 4,
        team: team('ws-target', 'admin'),
      },
      target: { organizationId: 'uoa-org-1', teamId: 'ws-target' },
      userId: source!.userId,
    }),
    /no longer matches this UnlikeOtherAI session/,
  )
})

// --- UOA is the authority for org/team roles (gap analysis, phase 4) ---------



test('direct principal boundary refuses a UOA-bound organisation before any identity write', async () => {
  const organizationId = randomUUID()
  const { client, state } = makeFake({ organizationId, withDefaultTeam: true })
  state.orgs[0]!.externalOrgId = 'uoa-bound-org'
  const before = state.users.length
  await assert.rejects(ensureTeamPrincipal(client, {
    email: 'direct@x.com', organizationId, projectId: randomUUID(), teamId: randomUUID(),
    channelId: null, claims: {}, teamRole: 'member',
  }), (error: Error) => error.name === 'UoaSubjectConflictError')
  assert.equal(state.users.length, before)
})
