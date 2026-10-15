import assert from 'node:assert/strict'
import test from 'node:test'
import { uoaDirectoryCacheFixture } from './fixtures/uoa-directory-cache.js'

import Fastify, { type FastifyInstance } from 'fastify'

// The roster client builds its settings from the environment at call time, so
// this has to be in place before the route module is imported.
process.env.UOA_DOMAIN ??= 'api.example.test'
process.env.UOA_CONFIG_URL ??= 'https://api.example.test/api/auth/sso/config'
process.env.UOA_JWKS_URL ??= 'https://api.example.test/.well-known/jwks.json'
process.env.UOA_REDIRECT_URL ??= 'https://app.example.test/login'
process.env.UOA_CONFIG_JWT_KID ??= 'test-kid'
process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64 ??= Buffer.from('not-a-real-key').toString('base64')
process.env.UOA_CLIENT_SECRET ??= 'test-client-secret'

const { registerTeamProvisioningRoutes } = await import('../src/routes/team-provisioning.js')
const {
  clearUoaTeamDirectoryCache,
} = await import('../src/services/uoa-directory-cache.js')
const { remember: rememberUoaTeamDirectory } = uoaDirectoryCacheFixture(() => ({
  subject: 'uoa-subject', organizationId: 'uoa-org-acme', teamId: 'uoa-team-design', tokenVersion: 1,
}))
const {
  isPathAddressableTeamSlug,
  tenantTeamPathUrl,
} = await import('../src/services/tenant-host-address.js')

const BASE = 'nessie.test'
const USER = 'user-one'

/**
 * A team is addressed by a path on its organisation's address:
 * `<org>.<base>/<team>` (docs/plans/2026-10-06-team-paths.md). A certificate
 * wildcard covers one label, so only the organisation is a hostname.
 *
 * What moved is where the team's name is written. What may be learned from it
 * did not: a member of the team gets its ids, and everybody else gets the
 * answer a made-up team gets, for at most one upstream read.
 */

/**
 * UOA holds `acme` with the teams `design` and `research`, and one team whose
 * slug the admin's static server answers for.
 */
const uoaFetch = (calls: string[]) => async (url: URL): Promise<Response> => {
  // What was asked, without the domain credentials every roster read carries.
  const asked = url.searchParams.get('team')
  calls.push(asked ? `${url.pathname} ${url.searchParams.get('org')}/${asked}` : url.pathname)
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  if (url.pathname === '/domain/teams/resolve' && url.searchParams.get('org') === 'acme') {
    const team = url.searchParams.get('team')
    if (team === 'design' || team === 'research') {
      return json(200, { ok: true, team_id: `uoa-team-${team}`, org_id: 'uoa-org-acme' })
    }
  }
  const address = /^\/domain\/teams\/uoa-team-(design|research|assets)\/address$/.exec(url.pathname)
  if (address) {
    return json(200, { ok: true, team_slug: address[1], org_slug: 'acme', team_name: 'T', org_name: 'Acme' })
  }
  return json(404, { ok: false, error: 'NOT_FOUND' })
}

const buildApp = ({ calls = [] as string[], uoa = true } = {}): FastifyInstance => {
  const app = Fastify({ logger: false })
  registerTeamProvisioningRoutes(
    app,
    {
      // The directory is stated by each case; a cold one finds no local rows.
      prisma: { team: { findMany: async () => [] } } as never,
      requireActorContext: () => ({
        actor: { actorType: 'user', actorId: USER },
        tenant: { organizationId: 'local-org' },
        actionContext: {
          requestId: 'req-1',
          ...(uoa
            ? {
              uoaIdentity: {
                subject: 'uoa-subject',
                organizationId: 'uoa-org-acme',
                teamId: 'uoa-team-design',
                tokenVersion: 1,
              },
            }
            : {}),
        },
      }),
      requireUserActor: () => true,
      teamHostBaseDomain: BASE,
      tlsCheckKey: undefined,
    } as never,
    {
      fetchImpl: uoaFetch(calls) as never,
      resolveHost: (async () => ['93.184.216.34']) as never,
    },
    { settings: null },
  )
  return app
}

const teamAt = async (app: FastifyInstance, host: string, team: string) =>
  app.inject({
    method: 'GET',
    url: `/api/hosts/team?host=${encodeURIComponent(host)}&team=${encodeURIComponent(team)}`,
  })

const addressOf = async (app: FastifyInstance, teamId: string, shape?: string): Promise<string | null> =>
  (await app.inject({
    method: 'GET',
    url: `/api/hosts/address?teamId=${teamId}${shape ? `&shape=${shape}` : ''}`,
  })).json().data.url

const holds = (teams: Array<[string, string]>): void => {
  clearUoaTeamDirectoryCache()
  rememberUoaTeamDirectory(USER, {
    entries: teams.map(([organizationId, teamId]) => ({ organizationId, teamId, label: 'T' })),
    pendingInvites: [],
  } as never)
}

const withApp = async (
  options: Parameters<typeof buildApp>[0],
  run: (app: FastifyInstance) => Promise<void>,
): Promise<void> => {
  const app = buildApp(options)
  try {
    await run(app)
  } finally {
    clearUoaTeamDirectoryCache()
    await app.close()
  }
}

const DESIGN = { externalOrgId: 'uoa-org-acme', externalTeamId: 'uoa-team-design' }

test('a member of the team an organisation address names in its path gets its ids', async () => {
  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']])
  await withApp({}, async (app) => {
    const response = await teamAt(app, `acme.${BASE}`, 'design')
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data.team, DESIGN)
    // A path is typed by hand more often than a hostname is, and a hostname
    // was never case-sensitive.
    assert.deepEqual((await teamAt(app, `acme.${BASE}`, 'Design')).json().data.team, DESIGN)
  })
})

/**
 * Somebody in the organisation but not in this team, and somebody outside the
 * organisation altogether, must both get what a made-up team gets — byte for
 * byte. A refusal that can be told apart from "no such team" would let anybody
 * map a customer's team names by walking paths.
 */
test('everybody else gets the answer a made-up team gets', async () => {
  for (const directory of [
    [['uoa-org-acme', 'uoa-team-research']],
    [['uoa-org-other', 'uoa-team-elsewhere']],
  ] as Array<Array<[string, string]>>) {
    holds(directory)
    await withApp({}, async (app) => {
      const real = await teamAt(app, `acme.${BASE}`, 'design')
      const madeUp = await teamAt(app, `acme.${BASE}`, 'no-such-team')
      assert.equal(real.json().data.team, null)
      assert.equal(real.statusCode, madeUp.statusCode)
      assert.equal(real.body, madeUp.body)
    })
  }
})

test('a probe of a team path costs at most one upstream read', async () => {
  const calls: string[] = []
  holds([['uoa-org-other', 'uoa-team-elsewhere']])
  await withApp({ calls }, async (app) => {
    await teamAt(app, `acme.${BASE}`, 'design')
    assert.deepEqual(calls, ['/domain/teams/resolve acme/design'])
  })

  // Somebody with no team anywhere can be in no team here: no read at all.
  const none: string[] = []
  holds([])
  await withApp({ calls: none }, async (app) => {
    assert.equal((await teamAt(app, `acme.${BASE}`, 'design')).json().data.team, null)
    assert.deepEqual(none, [])
  })
})

/**
 * These names are answered by the admin's static server before the app is
 * asked, so a team called one of them cannot be reached at a path. It is
 * refused before UOA is asked, like a slug UOA could not have issued.
 */
test('a slug that cannot be a path segment names no team, and asks nobody', async () => {
  const calls: string[] = []
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({ calls }, async (app) => {
    for (const slug of ['assets', 'api', 'healthz', 'licenses', 'a_b', '-design', '../design', 'de.sign']) {
      assert.equal((await teamAt(app, `acme.${BASE}`, slug)).json().data.team, null, slug)
    }
    assert.deepEqual(calls, [])
  })
})

test('a session with no UOA identity is told nothing at a team path', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({ uoa: false }, async (app) => {
    assert.equal((await teamAt(app, `acme.${BASE}`, 'design')).json().data.team, null)
  })
})

/**
 * The hostname form keeps answering while the admin still navigates to it, and
 * a `team` beside a hostname that already names one changes nothing.
 */
test('the hostname form is unchanged, with or without a team beside it', async () => {
  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']])
  await withApp({}, async (app) => {
    const byHost = await app.inject({
      method: 'GET',
      url: `/api/hosts/team?host=${encodeURIComponent(`design.acme.${BASE}`)}`,
    })
    assert.deepEqual(byHost.json().data.team, DESIGN)
    assert.deepEqual((await teamAt(app, `design.acme.${BASE}`, 'research')).json().data.team, DESIGN)
    // No team in the path of an organisation's address: the caller's only team
    // there, or nothing when there are several.
    const root = await app.inject({
      method: 'GET',
      url: `/api/hosts/team?host=${encodeURIComponent(`acme.${BASE}`)}`,
    })
    assert.equal(root.json().data.team, null)
  })
})

/**
 * A team's path address is the same for every reader and for the life of the
 * team — unlike the hostname form, where a sole team lives at its
 * organisation's root and moves when a second one appears.
 */
test('shape=path answers the path address, whatever else the reader holds', async () => {
  for (const directory of [
    [['uoa-org-acme', 'uoa-team-design']],
    [['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']],
    [['uoa-org-other', 'uoa-team-elsewhere']],
  ] as Array<Array<[string, string]>>) {
    holds(directory)
    await withApp({}, async (app) => {
      assert.equal(await addressOf(app, 'uoa-team-design', 'path'), `https://acme.${BASE}/design`)
    })
  }
})

test('shape=path has no address for an unknown team or an unaddressable slug', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-unknown', 'path'), null)
    // The team exists and has labels; its slug is the admin's bundle directory.
    assert.equal(await addressOf(app, 'uoa-team-assets', 'path'), null)
  })
})

test('without shape, and with shape=host, the address is the hostname form as before', async () => {
  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-design'), `https://design.acme.${BASE}`)
    assert.equal(await addressOf(app, 'uoa-team-design', 'host'), `https://design.acme.${BASE}`)
  })
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-design'), `https://acme.${BASE}`)
  })
})

test('the rule itself: which slugs are a path, and what the path is', () => {
  for (const slug of ['api', 'assets', 'healthz', 'licenses']) {
    assert.equal(isPathAddressableTeamSlug(slug), false, slug)
  }
  // App screens are not reserved: on an organisation's address the first
  // segment is always the team, so `projects` the team is `/projects/projects`.
  for (const slug of ['projects', 'channels', 'admin', 'settings', 'login', 'design']) {
    assert.equal(isPathAddressableTeamSlug(slug), true, slug)
  }
  const labels = { baseDomain: BASE, orgSlug: 'acme' }
  assert.equal(tenantTeamPathUrl({ ...labels, teamSlug: 'design' }), `https://acme.${BASE}/design`)
  assert.equal(tenantTeamPathUrl({ ...labels, teamSlug: 'assets' }), null)
})
