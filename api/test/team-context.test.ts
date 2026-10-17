import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { materializeUoaTeamSwitch } from '../src/services/uoa-team-switch.js'
import { resolveUoaTeamContext } from '../src/services/team-context.js'
import type { ExternalAuthTeam } from '../src/services/identity-display.js'
import { makeFake, identityFor, team } from './team-context-fixtures.js'

test('auto-provisions the per-UOA-org Organization and its team', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const ctx = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-backend')))

  assert.ok(ctx)
  // The UOA organisation maps 1:1 to its OWN local Organization — never the
  // pre-existing (legacy shared) org.
  assert.notEqual(ctx!.organizationId, orgId)
  const org = state.orgs.find((o) => o.id === ctx!.organizationId)
  assert.equal(org?.externalOrgId, 'uoa-org-1')
  // Organization names are UOA-owned and never copied into the local row.
  assert.equal(org?.name, null)
  const materializedTeam = state.teams.find((t) => t.id === ctx!.teamId)
  assert.equal(materializedTeam?.externalTeamId, 'ws-backend')
  assert.equal(materializedTeam?.externalOrgId, 'uoa-org-1')
  const project = state.projects.find((p) => p.id === ctx!.projectId)
  assert.equal(project?.organizationId, ctx!.organizationId)
  // The stable subject is linked, while UOA-owned membership and profiles
  // remain absent from local User and membership rows.
  assert.equal(state.organizationPrincipals[0]?.uoaSub, 'subject:a@x.com')
  assert.equal(state.users[0]?.email, null)
  assert.equal(state.users[0]?.displayName, null)
  assert.equal(state.orgMembers.length, 0)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
  // A #general channel is created and the user joins it.
  assert.equal(state.channels.filter((c) => c.teamId === ctx!.teamId).length, 1)
  assert.equal(state.channelMembers.length, 1)
  // The brand-new Organization's shared #general and #random arrive with it:
  // public and memberless, in the system-managed channel root.
  assert.equal(
    state.channels.filter((c) => state.systemManagedTeamIds.has(c.teamId)).length,
    2,
  )
  // A brand-new Organization gets the default policy rules (deny-by-default
  // engine), scoped to exactly that org.
  assert.ok(state.policyRules.length > 0)
  assert.ok(state.policyRules.every((r) => r.organizationId === ctx!.organizationId))
})

test('two UOA organisations resolve to two distinct local Organizations', async () => {
  const { client, state } = makeFake({})
  const orgA: ExternalAuthTeam = {
    activeOrgId: 'uoa-org-a',
    activeTeamId: 'ws-a',
    teamIds: ['ws-a'],
    teamRoles: {},
  }
  const orgB: ExternalAuthTeam = {
    activeOrgId: 'uoa-org-b',
    activeTeamId: 'ws-b',
    teamIds: ['ws-b'],
    teamRoles: {},
  }

  const a = await resolveUoaTeamContext(client, identityFor('a@x.com', orgA, 'sub-1'))
  const b = await resolveUoaTeamContext(client, identityFor('a@x.com', orgB, 'sub-1'))

  assert.ok(a && b)
  assert.notEqual(a!.organizationId, b!.organizationId)
  assert.equal(state.orgs.find((o) => o.id === a!.organizationId)?.externalOrgId, 'uoa-org-a')
  assert.equal(state.orgs.find((o) => o.id === b!.organizationId)?.externalOrgId, 'uoa-org-b')
  // One stable user has a separately scoped principal in each organization.
  assert.equal(a!.userId, b!.userId)
  assert.equal(state.organizationPrincipals.filter((m) => m.userId === a!.userId).length, 2)
  assert.equal(state.orgMembers.length, 0)
  // Each org got its own policy-rule scope.
  assert.ok(state.policyRules.some((r) => r.organizationId === a!.organizationId))
  assert.ok(state.policyRules.some((r) => r.organizationId === b!.organizationId))
  // A second login into org A reuses the same Organization row.
  const again = await resolveUoaTeamContext(client, identityFor('a@x.com', orgA, 'sub-1'))
  assert.equal(again!.organizationId, a!.organizationId)
  assert.equal(state.orgs.filter((o) => o.externalOrgId !== null).length, 2)
})

test('auto-provisions the sole UOA team when the chooser omits active', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const soleTeam: ExternalAuthTeam = {
    orgId: 'uoa-org-only',
    orgRole: 'owner',
    teamIds: ['ws-only'],
    teamRoles: { 'ws-only': 'owner' },
  }

  const ctx = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', soleTeam),
  )

  assert.ok(ctx)
  const team = state.teams.find((item) => item.id === ctx!.teamId)
  assert.equal(team?.externalTeamId, 'ws-only')
  assert.equal(team?.externalOrgId, 'uoa-org-only')
})

test('two different teams resolve to two different Nessie teams (isolated environments)', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const backend = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-backend')))
  const design = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-design')))

  assert.ok(backend && design)
  assert.notEqual(backend!.teamId, design!.teamId)
  assert.notEqual(backend!.projectId, design!.projectId)
  assert.equal(state.teams.filter((t) => !state.systemManagedTeamIds.has(t.id)).length, 2)
})

test('the same team resolves to the same team for a second user (shared environment)', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const first = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-shared', 'owner')))
  const second = await resolveUoaTeamContext(client, identityFor('b@x.com', team('ws-shared', 'member')))

  assert.ok(first && second)
  assert.equal(first!.teamId, second!.teamId)
  assert.equal(state.teams.filter((t) => !state.systemManagedTeamIds.has(t.id)).length, 1)
  // Both stable principals map to the one team; UOA remains membership owner.
  assert.equal(state.organizationPrincipals.filter((m) => m.organizationId === first!.organizationId).length, 2)
  assert.equal(state.teamMembers.length, 0)
})

test('rejects an existing team bound to the same team id under another external org', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const first = await resolveUoaTeamContext(
    client,
    identityFor('owner@x.com', team('ws-shared', 'owner')),
  )
  assert.ok(first)
  const boundTeam = state.teams.find((team) => team.id === first.teamId)
  assert.ok(boundTeam)
  boundTeam.externalOrgId = 'different-uoa-org'
  const projectCount = state.projects.length

  await assert.rejects(
    resolveUoaTeamContext(
      client,
      identityFor('attacker@x.com', team('ws-shared')),
    ),
    /conflict with an existing team binding/,
  )
  assert.equal(state.projects.length, projectCount)
  assert.equal(state.users.some((user) => user.email === 'attacker@x.com'), false)
})

test('no team selection scopes to the shared org, never a UOA org (legacy behaviour)', async () => {
  const orgId = randomUUID()
  const { client, defaultTeamId } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  // A UOA login materialises its per-org team; a later login with no
  // team claim at all (generic OIDC shape) stays in the legacy shared
  // org's default team — it cannot reach into a UOA organization it holds no
  // claim for.
  const first = await resolveUoaTeamContext(client, identityFor('a@x.com', team('ws-only')))
  const again = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))

  assert.ok(first && again)
  assert.notEqual(first!.organizationId, orgId)
  assert.equal(again!.organizationId, orgId)
  assert.equal(again!.teamId, defaultTeamId)
})

test('a brand-new user with no team claim lands in the default team (non-UOA OIDC)', async () => {
  const orgId = randomUUID()
  const { client, defaultTeamId } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  const ctx = await resolveUoaTeamContext(client, identityFor('new@x.com', undefined))

  assert.ok(ctx)
  assert.equal(ctx!.teamId, defaultTeamId)
})

test('an existing bound team does not persist UOA team roles as local membership', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  // Owner materialises the team; a later admin joins with role mapped admin.
  await resolveUoaTeamContext(client, identityFor('owner@x.com', team('ws-eng', 'owner')))
  const adminCtx = await resolveUoaTeamContext(client, identityFor('admin@x.com', team('ws-eng', 'admin')))

  assert.ok(adminCtx)
  assert.equal(state.teamMembers.length, 0)
  assert.equal(state.projectMembers.length, 0)
})

test('team switch materialization uses the authoritative target role and is idempotent', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })
  const target = { organizationId: 'uoa-org-1', teamId: 'ws-target' }
  await resolveUoaTeamContext(
    client,
    identityFor('owner@x.com', team(target.teamId, 'owner')),
  )
  const source = await resolveUoaTeamContext(
    client,
    identityFor('switcher@x.com', team('ws-source', 'member'), 'uoa-user-switcher'),
  )
  assert.ok(source)

  const materialize = () => materializeUoaTeamSwitch(client, {
    identity: {
      displayName: 'Switching Admin',
      email: 'switcher@x.com',
      externalSubject: 'uoa-user-switcher',
      uoaTokenVersion: 4,
      team: team(target.teamId, 'admin'),
    },
    // The system-agent bootstrap that follows a materialization reaches
    // Prisma models this fake does not carry; it is best-effort by contract
    // and its real-row proof is `uoa-team-switch-system-agents-db.test.ts`.
    onSystemAgentsBootstrapError: () => {},
    target,
    userId: source!.userId,
  })
  await materialize()
  await materialize()

  const targetTeam = state.teams.find(
    (team) => team.externalTeamId === target.teamId,
  )
  assert.ok(targetTeam)
  assert.equal(state.teamMembers.length, 0)
  const targetOrg = state.orgs.find((org) => org.externalOrgId === target.organizationId)
  assert.ok(targetOrg)
  assert.ok(state.organizationPrincipals.some((principal) =>
    principal.organizationId === targetOrg!.id && principal.userId === source!.userId))
})

test('a cross-org team switch materializes the TARGET organization and its links', async () => {
  const { client, state } = makeFake({})
  const source = await resolveUoaTeamContext(
    client,
    identityFor('mover@x.com', team('ws-source', 'member'), 'uoa-sub-mover'),
  )
  assert.ok(source)
  const target = { organizationId: 'uoa-org-2', teamId: 'ws-elsewhere' }
  const targetTeamClaim: ExternalAuthTeam = {
    activeOrgId: target.organizationId,
    activeTeamId: target.teamId,
    teamIds: [target.teamId],
    teamRoles: { [target.teamId]: 'member' },
  }
  const syncsBefore = state.linkSyncs.length

  await materializeUoaTeamSwitch(client, {
    identity: {
      displayName: 'Mover',
      email: 'mover@x.com',
      externalSubject: 'uoa-sub-mover',
      uoaTokenVersion: 4,
      team: targetTeamClaim,
    },
    onSystemAgentsBootstrapError: () => {},
    target,
    userId: source!.userId,
  })

  // The switch landed in a brand-new per-UOA-org Organization…
  const targetOrg = state.orgs.find((o) => o.externalOrgId === 'uoa-org-2')
  assert.ok(targetOrg)
  assert.notEqual(targetOrg!.id, source!.organizationId)
  const targetTeam = state.teams.find((t) => t.externalTeamId === target.teamId)
  assert.ok(targetTeam)
  assert.equal(
    state.projects.find((p) => p.id === targetTeam!.projectId)?.organizationId,
    targetOrg!.id,
  )
  // …with the mover linked by stable subject, not a copied org membership…
  assert.ok(state.organizationPrincipals.some(
    (m) => m.organizationId === targetOrg!.id && m.userId === source!.userId,
  ))
  assert.equal(state.orgMembers.length, 0)
  // …and the TARGET org's first-party account links synced, so the rescope
  // binding advance (which requires the target-org `nessie` link) can commit.
  assert.ok(state.linkSyncs.length > syncsBefore)
})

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

test('a UOA login does not adopt a local principal by email', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  // A genuine local OIDC principal has an email but no UOA subject.
  const legacy = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))
  assert.ok(legacy)
  assert.equal(state.users[0]?.uoaSub, null)

  const uoa = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-adopted'),
  )

  assert.ok(uoa)
  assert.notEqual(uoa!.userId, legacy!.userId)
  assert.equal(state.users.length, 2)
  assert.equal(state.users[0]?.uoaSub, null)
  assert.equal(state.users[1]?.uoaSub, 'uoa-sub-adopted')
  assert.equal(state.users[1]?.email, null)
})

test('different UOA subjects never join by an equal email address', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId })

  const bound = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-original'),
  )
  assert.ok(bound)
  const second = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-other'),
  )
  assert.ok(second)
  assert.notEqual(second!.userId, bound!.userId)
  assert.equal(state.users.length, 2)
  assert.equal(state.users[0]?.uoaSub, 'uoa-sub-original')
  assert.equal(state.users[1]?.uoaSub, 'uoa-sub-other')
  assert.equal(state.users[1]?.email, null)
})

test('a non-UOA login keeps email keying and never claims a subject', async () => {
  const orgId = randomUUID()
  const { client, state } = makeFake({ organizationId: orgId, withDefaultTeam: true })

  const uoaCtx = await resolveUoaTeamContext(
    client,
    identityFor('a@x.com', team('ws-eng'), 'uoa-sub-1'),
  )
  // Generic OIDC may not reuse the bound UOA principal through its absent
  // local email copy; it creates a distinct local identity.
  const genericCtx = await resolveUoaTeamContext(client, identityFor('a@x.com', undefined))

  assert.ok(uoaCtx && genericCtx)
  assert.notEqual(genericCtx!.userId, uoaCtx!.userId)
  assert.equal(state.users[0]?.uoaSub, 'uoa-sub-1')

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
