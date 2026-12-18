import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { PinnedFetch } from '@nessie/runtime'

import { runPeopleSearchTool } from '../src/run/pa-tools/people.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'

/**
 * `people_search` is the shared search's person kind
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, T5): the run's
 * team's whole roster from the authority that holds it, every page of it, then
 * the one name matcher. The local arm's team boundary against real rows is in
 * `test/db/people-search-team.test.ts`.
 */

const ORGANIZATION_ID = '20000000-0000-4000-8000-000000000001'
const TEAM_ID = '20000000-0000-4000-8000-000000000002'
const CHANNEL_ID = '20000000-0000-4000-8000-000000000003'
const USER_ID = '20000000-0000-4000-8000-000000000004'
const EXTERNAL_ORG_ID = 'org_acme'
const EXTERNAL_TEAM_ID = 'team_design'
const uoaPrivateKeyPem = String(
  crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'pem',
    type: 'pkcs8',
  }),
)

const uoaEnv = {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(uoaPrivateKeyPem).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
}

const withUoaEnv = async (run: () => Promise<void>): Promise<void> => {
  const previous = { ...process.env }
  Object.assign(process.env, uoaEnv)
  try {
    await run()
  } finally {
    for (const key of Object.keys(process.env)) {
      if (!(key in previous)) delete process.env[key]
    }
    Object.assign(process.env, previous)
  }
}

type Calls = { localReads: number; subjectJoins: number[]; references: string[] }

const idFor = (subject: string): string => {
  const hex = crypto.createHash('sha256').update(subject).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * The tool's reads, told apart by shape: the roster join on `uoaSub`, the
 * lines' join on `id`, the local roster on team membership, and a principal
 * reference for a UOA member Nessie has not referenced before.
 */
const makePrisma = (calls: Calls, options: { bound: boolean; linked?: { id: string; uoaSub: string }[] }) => {
  const users = [...(options.linked ?? [])]
  return {
    team: {
      findFirst: async ({ where }: { where: { id: string } }) => {
        assert.equal(where.id, TEAM_ID)
        return {
          externalOrgId: options.bound ? EXTERNAL_ORG_ID : null,
          externalTeamId: options.bound ? EXTERNAL_TEAM_ID : null,
          project: { organization: { externalOrgId: options.bound ? EXTERNAL_ORG_ID : null } },
        }
      },
    },
    user: {
      // Nobody here is a guest of the team.
      findFirst: async () => null,
      findMany: async ({ where }: { where: Record<string, unknown> }) => {
        const bySubject = where.uoaSub as { in?: string[] } | undefined
        if (bySubject?.in) {
          calls.subjectJoins.push(bySubject.in.length)
          return users.filter((user) => bySubject.in!.includes(user.uoaSub))
        }
        const byId = where.id as { in?: string[] } | undefined
        if (byId?.in) return users.filter((user) => byId.in!.includes(user.id))
        calls.localReads += 1
        // The local roster is this team's active people, never the organisation's.
        assert.deepEqual(where.teamMembers, { some: { teamId: TEAM_ID } })
        assert.deepEqual(where.organizationMembers, {
          some: { organizationId: ORGANIZATION_ID, deactivatedAt: null },
        })
        return [{
          id: USER_ID, displayName: 'Local Lena', email: 'lena@local.test', avatarUrl: null,
          avatarAttachmentId: null, organizationMembers: [{ role: 'member' }],
        }]
      },
      upsert: async ({ where }: { where: { uoaSub: string } }) => {
        calls.references.push(where.uoaSub)
        const user = { id: idFor(where.uoaSub), uoaSub: where.uoaSub }
        users.push(user)
        return user
      },
    },
    channel: { findMany: async () => [] },
  } as unknown as PrismaClient
}

const makeContext = (prisma: PrismaClient): BuiltinToolRuntimeContext =>
  ({
    agentId: '20000000-0000-4000-8000-00000000000e',
    agentKind: 'personal_assistant',
    actorContext: {
      actor: { actorId: USER_ID, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: ORGANIZATION_ID, teamId: TEAM_ID },
      actionContext: {
        requestId: 'req-people-search',
        uoaIdentity: {
          organizationId: EXTERNAL_ORG_ID,
          subject: 'usr_ada',
          teamId: EXTERNAL_TEAM_ID,
          tokenVersion: 7,
        },
      },
    },
    channel: { id: CHANNEL_ID, organizationId: ORGANIZATION_ID, owningTeamId: TEAM_ID },
    prisma,
  }) as unknown as BuiltinToolRuntimeContext

/** 230 active members over three pages: more than the 100 the old read stopped at. */
const ROSTER = [
  { subject: 'usr_ada', identity: { displayName: 'Ada Lovelace', email: 'ada@acme.test' }, teamRole: 'owner' },
  ...Array.from({ length: 225 }, (_, index) => ({
    subject: `usr_filler_${index}`,
    identity: { displayName: `Filler Person ${index}`, email: `filler${index}@acme.test` },
  })),
  // Past the first hundred, where the old read never looked.
  { subject: 'usr_jiri', identity: { displayName: 'Jiří Dvořák', email: 'jiri@acme.test' } },
  { subject: 'usr_anna', identity: { displayName: 'Анна Петрова', email: 'anna@acme.test' } },
  { subject: 'usr_pia', identity: { displayName: 'Pía Rasmussen', email: 'pia@acme.test' } },
  { subject: 'usr_ondrej', identity: { displayName: 'Ondřej Novák', email: 'ondrej@acme.test' } },
].map((row) => ({ ...row, orgRole: 'member', status: 'ACTIVE' }))

const json = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })

const rosterDeps = (urls: string[], respond: (url: URL) => Response) => ({
  fetchImpl: (async (url: URL) => {
    urls.push(url.toString())
    return respond(new URL(url.toString()))
  }) as PinnedFetch,
  resolveHost: async () => ['93.184.216.34'],
})

/** The team's paged `/members` read, a hundred at a time. */
const respondRoster = (url: URL): Response => {
  assert.equal(url.pathname, `/org/organisations/${EXTERNAL_ORG_ID}/teams/${EXTERNAL_TEAM_ID}/members`)
  assert.equal(url.searchParams.get('status'), 'ACTIVE')
  assert.equal(url.searchParams.get('limit'), '100')
  const page = Number(url.searchParams.get('cursor') ?? '0')
  const rows = ROSTER.slice(page * 100, page * 100 + 100)
  const hasMore = (page + 1) * 100 < ROSTER.length
  return json({ data: rows, meta: { hasMore, nextCursor: hasMore ? String(page + 1) : null } })
}

const search = async (query: string, options: { bound?: boolean; linked?: { id: string; uoaSub: string }[] } = {},
  respond: (url: URL) => Response = respondRoster) => {
  const calls: Calls = { localReads: 0, subjectJoins: [], references: [] }
  const urls: string[] = []
  const prisma = makePrisma(calls, { bound: options.bound ?? true, linked: options.linked })
  const result = await runPeopleSearchTool(makeContext(prisma), query, 10, rosterDeps(urls, respond))
  return { result, calls, urls }
}

test('a roster of more than a hundred is read to its last page, and found past the first hundred', async () => {
  await withUoaEnv(async () => {
    const { result, calls, urls } = await search('jiri')
    assert.equal(urls.length, 3)
    assert.equal(calls.localReads, 0)
    // Every subject the roster named is joined to Nessie's principals in one read.
    assert.deepEqual(calls.subjectJoins, [230])
    assert.match(result.outputPreview, /^People \(1\) — UnlikeOtherAI team roster$/m)
    assert.match(result.outputPreview,
      /^1\. Jiří Dvořák <jiri@acme\.test> \| uoaSub=usr_jiri \| userId=[0-9a-f-]{36} \| role=member \| status=ACTIVE$/m)
    // Somebody Nessie never referenced gets a principal reference, never a profile copy.
    assert.deepEqual(calls.references, ['usr_jiri'])
  })
})

test('Czech, Cyrillic, misspelt and shortened names find the right person', async () => {
  await withUoaEnv(async () => {
    for (const [query, name] of [
      ['Jiří', 'Jiří Dvořák'], ['dvorak', 'Jiří Dvořák'], ['анна', 'Анна Петрова'], ['Петрова', 'Анна Петрова'],
      ['pia', 'Pía Rasmussen'], ['Rasmusen', 'Pía Rasmussen'], ['ondra', 'Ondřej Novák'], ['Lovelce', 'Ada Lovelace'],
    ] as const) {
      const { result } = await search(query)
      const lines = result.outputPreview.split('\n').slice(1)
      assert.equal(lines.length, 1, `${query}: ${result.outputPreview}`)
      assert.match(lines[0]!, new RegExp(`^1\\. ${name}`), query)
    }
  })
})

test('the acting person is marked, by the id Nessie already holds for them', async () => {
  await withUoaEnv(async () => {
    const { result, calls } = await search('ada', { linked: [{ id: USER_ID, uoaSub: 'usr_ada' }] })
    assert.match(result.outputPreview,
      new RegExp(`^1\\. Ada Lovelace \\(you\\) <ada@acme\\.test> \\| uoaSub=usr_ada \\| userId=${USER_ID} \\| role=owner`, 'm'))
    assert.deepEqual(calls.references, [])
  })
})

test('an exact id of somebody outside the roster answers as a missing one', async () => {
  await withUoaEnv(async () => {
    const outsider = { id: '20000000-0000-4000-8000-0000000000aa', uoaSub: 'usr_elsewhere' }
    const linked = [{ id: USER_ID, uoaSub: 'usr_ada' }, outsider]
    const hidden = await search(`person:${outsider.id}`, { linked })
    const missing = await search('person:20000000-0000-4000-8000-0000000000bb', { linked })
    assert.equal(hidden.result.outputPreview, missing.result.outputPreview.replace('0000000000bb', '0000000000aa'))
    assert.match(hidden.result.outputPreview, /^No people matched/)
    const allowed = await search(`person:${USER_ID}`, { linked })
    assert.match(allowed.result.outputPreview, /^1\. Ada Lovelace \(you\)/m)
  })
})

test('an unlinked organisation reads its own team\'s local accounts and never calls UOA', async () => {
  await withUoaEnv(async () => {
    const { result, calls, urls } = await search('lena', { bound: false }, () => {
      throw new Error('an unlinked organisation must not reach UOA')
    })
    assert.equal(urls.length, 0)
    assert.equal(calls.localReads, 1)
    assert.match(result.outputPreview, new RegExp(`^1\\. Local Lena \\(you\\) <lena@local\\.test> \\| userId=${USER_ID} \\| role=member$`, 'm'))
    assert.doesNotMatch(result.outputPreview, /UnlikeOtherAI/)
  })
})

test('a bound organisation on a deployment without UOA credentials says so, never a local answer', async () => {
  assert.equal(process.env.UOA_DOMAIN, undefined)
  await assert.rejects(search('lena'), (error: Error) => {
    assert.match(error.message, /could not be read/)
    assert.match(error.message, /no local answer/)
    return true
  })
})

test('a failed or refused UOA read is reported in words — never a local fallback', async () => {
  await withUoaEnv(async () => {
    for (const status of [503, 403]) {
      await assert.rejects(search('ada', {}, () => json({ error: 'nope' }, status)), (error: Error) => {
        assert.match(error.message, /could not be read/)
        assert.match(error.message, /no local answer/)
        return true
      })
    }
  })
})

test('a roster whose pages never end is an incomplete answer, not a truncated one', async () => {
  await withUoaEnv(async () => {
    await assert.rejects(
      search('ada', {}, (url) => json({ data: ROSTER.slice(0, 1), meta: { hasMore: true,
        nextCursor: url.searchParams.get('cursor') ?? 'again' } })),
      /could not be read \(UnlikeOtherAI returned an incomplete team roster\.\)/,
    )
  })
})
