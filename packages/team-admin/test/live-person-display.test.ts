import assert from 'node:assert/strict'
import test from 'node:test'
import { withRosterSettings } from './uoa-roster-fixture.js'
import { listActiveTeamPeople } from '../src/guest-roster.js'
import { createLivePersonDisplayResolver, type LivePersonDisplayResolver } from '../src/live-person-display.js'
import type { UoaRosterDeps } from '../src/uoa-org-roster.js'

type DisplayPrisma = Parameters<LivePersonDisplayResolver['resolve']>[0]
const identity = { organizationId: 'org-upstream', teamId: 'team-upstream', subject: 'viewer', tokenVersion: 3,
  assuranceCredentialId: '00000000-0000-4000-8000-000000000001' }
const input = { organizationId: 'org-local', teamId: 'team-local', userIds: ['one', 'missing'], identity }
const references = [{ id: 'one', uoaSub: 'subject-one' }, { id: 'missing', uoaSub: 'subject-missing' }]

// The fake accepts only the bounded, profile-free reads this projection owns.
const boundStore = (rows = references): DisplayPrisma => ({
  organization: { findUnique: async (query: unknown) => {
    assert.deepEqual(query, { where: { id: 'org-local' }, select: { externalOrgId: true } })
    return { externalOrgId: 'org-upstream' }
  } },
  team: { findFirst: async (query: unknown) => {
    assert.deepEqual(query, { where: { id: 'team-local', externalOrgId: 'org-upstream',
      project: { organizationId: 'org-local' }, externalTeamId: { not: null } }, select: { externalTeamId: true } })
    return { externalTeamId: 'team-upstream' }
  } },
  user: { findMany: async (query: unknown) => {
    assert.deepEqual(query, { where: { id: { in: rows.map(row => row.id).sort() } },
      select: { id: true, uoaSub: true } })
    return rows
  } },
} as unknown as DisplayPrisma)

// Every read here is made as the signed-in person: UnlikeOtherAI answers Nessie alone only in
// organisations Nessie created.
const transport = (respond: (subjects: string[]) => Response, status = 'all'): UoaRosterDeps => ({
  assuranceResolver: async scope => {
    assert.equal(scope.subject, identity.subject)
    assert.equal(scope.assuranceCredentialId, identity.assuranceCredentialId)
    return 'fixture-confidential-assurance'
  },
  resolveHost: async () => ['93.184.216.34'],
  fetchImpl: async (url, init) => {
    assert.equal(url.pathname, '/org/organisations/org-upstream/teams/team-upstream/members')
    assert.equal(url.searchParams.get('status'), status)
    assert.ok(new Headers(init?.headers as Record<string, string>).get('x-uoa-subject-assertion'))
    const subjects = (url.searchParams.get('subject_ids') ?? '').split(',')
    assert.ok(subjects.length <= 100)
    return respond(subjects)
  },
})
const response = (name: string) => Response.json({ data: [{ subject: 'subject-one',
  displayName: name, email: 'live@example.test', status: 'ACTIVE' }], meta: { hasMore: false } })

test('display caches belong to one app; missing subjects remain null and invalidation never serves stale data', async () => {
  await withRosterSettings(async () => {
    let firstCalls = 0
    let unavailable = false
    const first = createLivePersonDisplayResolver(transport(() => {
      firstCalls += 1
      return unavailable ? new Response('Unavailable', { status: 503 }) : response('First app')
    }))
    const second = createLivePersonDisplayResolver(transport(() => response('Second app')))
    const rows = await first.resolve(boundStore(), input)
    assert.equal(rows.find(row => row.userId === 'one')?.displayName, 'First app')
    assert.deepEqual(rows.find(row => row.userId === 'missing'), { userId: 'missing', subject: 'subject-missing',
      displayName: null, email: null, avatarUrl: null, lifecycle: null })
    rows[0]!.displayName = 'Changed by caller'
    assert.equal((await first.resolve(boundStore(), input))[0]?.displayName, 'First app')
    assert.equal(firstCalls, 1)
    assert.equal((await second.resolve(boundStore(), input))[0]?.displayName, 'Second app')
    unavailable = true
    first.invalidateOrganization('org-upstream')
    await assert.rejects(first.resolve(boundStore(), input), /503|unavailable/i)
    assert.equal((await second.resolve(boundStore(), input))[0]?.displayName, 'Second app')
    await assert.rejects(first.resolve(boundStore(), { ...input, identity: { ...identity, teamId: 'other-team' } }),
      /selected team proof/)
    await assert.rejects(first.resolve(boundStore(), { ...input, identity: undefined }), /selected team proof/)
  })
})

test('exact-team display reads batch only requested subjects and reject upstream disclosure outside the batch', async () => {
  await withRosterSettings(async () => {
    const rows = Array.from({ length: 205 }, (_, index) => ({ id: `person-${index}`, uoaSub: `subject-${index}` }))
    let calls = 0
    const directory = createLivePersonDisplayResolver(transport(subjects => {
      calls += 1
      return Response.json({ data: subjects.map(subject => ({ subject, displayName: subject })) })
    }))
    const displayed = await directory.resolve(boundStore(rows), { ...input, userIds: rows.map(row => row.id) })
    assert.equal(displayed.length, 205)
    assert.equal(calls, 3)
    const invalid = createLivePersonDisplayResolver(transport(() => Response.json({ data: [{ subject: 'outsider' }] })))
    await assert.rejects(invalid.resolve(boundStore(), input), /invalid subject/)
  })
})

test('a guest reads the team roster as themselves, naming the people they work with', async () => {
  await withRosterSettings(async () => {
    const prisma = { user: {
      findFirst: async () => ({ id: 'guest' }),
      findMany: async () => [{ id: 'one', uoaSub: 'subject-one' }, { id: 'guest', uoaSub: 'viewer' }],
    } } as unknown as Parameters<typeof listActiveTeamPeople>[0]
    const asked: string[][] = []
    const people = await listActiveTeamPeople(prisma, { teamId: 'team-local', identity,
      team: { externalOrgId: 'org-upstream', externalTeamId: 'team-upstream' } }, transport(subjects => {
      asked.push(subjects)
      return response('Someone in the project')
    }, 'ACTIVE'))
    assert.deepEqual(asked, [['subject-one', 'viewer']])
    assert.deepEqual(people.map(person => person.displayName), ['Someone in the project'])
  })
})

test('local profiles remain local and are narrowed by both organisation and selected team', async () => {
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findMany: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: { in: ['missing', 'one'] }, uoaSub: null,
        organizationMembers: { some: { organizationId: 'org-local', deactivatedAt: null } },
        teamMembers: { some: { teamId: 'team-local' } } },
      select: { id: true, displayName: true, email: true, avatarUrl: true,avatarAttachmentId:true } })
      return [{ id: 'one', displayName: 'Local person', email: 'local@example.test', avatarUrl: null }]
    } } } as unknown as DisplayPrisma
  const displayed = await createLivePersonDisplayResolver().resolve(prisma, { ...input, identity: undefined })
  assert.equal(displayed[0]?.displayName,
    'Local person')
})
