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
  isSoleTeamInItsOrganisation,
  soleTeamInOrganisation,
  tenantTeamOrigin,
} = await import('../src/services/tenant-host-address.js')

const BASE = 'nessie.test'
const USER = 'user-one'

/**
 * An organisation with a single team is entered by its own name
 * (docs/standards/team-hosts.md, "An organisation's address"): `<org>.<base>`
 * opens the team, and the directory of teams is only for somebody with several
 * to choose between.
 *
 * "Single" is counted from the caller's own directory. UOA does not say how
 * many teams an organisation has — the label is guessable and a tenant's
 * structure is not public — so nothing here may name a team the caller is not
 * already in, and every refusal has to be the answer a made-up address gets.
 */

/** UOA holds one organisation, `acme`, with the teams `design` and `research`. */
const uoaFetch = (calls: string[], unavailable: boolean) => async (url: URL): Promise<Response> => {
  calls.push(url.pathname)
  const json = (status: number, body: unknown): Response =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  if (url.pathname === '/domain/organisations/resolve') {
    if (unavailable) return json(503, { error: 'private upstream detail' })
    return url.searchParams.get('org') === 'acme'
      ? json(200, { ok: true, org_id: 'uoa-org-acme', org_name: 'Acme', org_slug: 'acme' })
      : json(404, { ok: false, error: 'NOT_FOUND' })
  }
  const address = /^\/domain\/teams\/uoa-team-(design|research)\/address$/.exec(url.pathname)
  if (address) {
    return json(200, { ok: true, team_slug: address[1], org_slug: 'acme', team_name: 'T', org_name: 'Acme' })
  }
  return json(404, { ok: false, error: 'NOT_FOUND' })
}

const buildApp = ({ calls = [] as string[], uoa = true, unavailable = false } = {}): FastifyInstance => {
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
      fetchImpl: uoaFetch(calls, unavailable) as never,
      resolveHost: (async () => ['93.184.216.34']) as never,
    },
    { settings: null },
  )
  return app
}

const teamBehind = async (app: FastifyInstance, host: string) =>
  app.inject({ method: 'GET', url: `/api/hosts/team?host=${encodeURIComponent(host)}` })

const addressOf = async (app: FastifyInstance, teamId: string): Promise<string | null> =>
  (await app.inject({ method: 'GET', url: `/api/hosts/address?teamId=${teamId}` })).json().data.url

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

test('an organisation address is the team of somebody with exactly one team there', async () => {
  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-other', 'uoa-team-elsewhere']])
  await withApp({}, async (app) => {
    const response = await teamBehind(app, `acme.${BASE}`)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data.team, {
      externalOrgId: 'uoa-org-acme',
      externalTeamId: 'uoa-team-design',
    })
  })
})

test('an upstream outage is retryable and never becomes a cached no-team answer', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({ unavailable: true }, async (app) => {
    const response = await teamBehind(app, `acme.${BASE}`)
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
    assert.equal(response.body.includes('private upstream detail'), false)
    const publicResolution = await app.inject({ url: `/api/hosts/resolve?host=acme.${BASE}` })
    assert.equal(publicResolution.statusCode, 503)
    assert.equal(publicResolution.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  })
})

test('with several teams there it names none: that address is the directory', async () => {
  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']])
  await withApp({}, async (app) => {
    assert.equal((await teamBehind(app, `acme.${BASE}`)).json().data.team, null)
  })
})

/**
 * Somebody outside the organisation must learn nothing from its address —
 * not that it has one team, not that it exists. The answer is the one a
 * made-up organisation gets, byte for byte.
 */
test('an outsider gets the answer a made-up organisation gets', async () => {
  holds([['uoa-org-other', 'uoa-team-elsewhere']])
  await withApp({}, async (app) => {
    const real = await teamBehind(app, `acme.${BASE}`)
    const madeUp = await teamBehind(app, `no-such-org.${BASE}`)
    assert.equal(real.json().data.team, null)
    assert.equal(real.statusCode, madeUp.statusCode)
    assert.equal(real.body, madeUp.body)
  })
})

test('a probe of an organisation address costs at most one upstream read', async () => {
  const calls: string[] = []
  holds([['uoa-org-other', 'uoa-team-elsewhere']])
  await withApp({ calls }, async (app) => {
    await teamBehind(app, `acme.${BASE}`)
    assert.deepEqual(calls, ['/domain/organisations/resolve'])
  })

  // Somebody with no team anywhere cannot have a sole one: no read at all.
  const none: string[] = []
  holds([])
  await withApp({ calls: none }, async (app) => {
    assert.equal((await teamBehind(app, `acme.${BASE}`)).json().data.team, null)
    assert.deepEqual(none, [])
  })
})

test('a session with no UOA identity is told nothing on an organisation address', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({ uoa: false }, async (app) => {
    assert.equal((await teamBehind(app, `acme.${BASE}`)).json().data.team, null)
  })
})

/**
 * The address a switch lands on has to be one that opens the team it switched
 * to. Both routes read the same directory through the same rule, so they
 * cannot disagree: `/api/hosts/address` says the organisation's own address
 * exactly when `/api/hosts/team` answers that address with this team.
 */
test('a sole team lives at its organisation address; one of several keeps its own', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-design'), `https://acme.${BASE}`)
    assert.deepEqual((await teamBehind(app, `acme.${BASE}`)).json().data.team, {
      externalOrgId: 'uoa-org-acme',
      externalTeamId: 'uoa-team-design',
    })
  })

  holds([['uoa-org-acme', 'uoa-team-design'], ['uoa-org-acme', 'uoa-team-research']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-design'), `https://design.acme.${BASE}`)
    assert.equal(await addressOf(app, 'uoa-team-research'), `https://research.acme.${BASE}`)
  })
})

/**
 * The organisation's address would open the caller's own team there, not the
 * one asked about — so a team outside their directory keeps its full address,
 * as does every team for a session with no directory at all.
 */
test('a team the caller does not hold is never addressed by the organisation alone', async () => {
  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({}, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-research'), `https://research.acme.${BASE}`)
    assert.equal(await addressOf(app, 'uoa-team-unknown'), null)
  })

  holds([['uoa-org-acme', 'uoa-team-design']])
  await withApp({ uoa: false }, async (app) => {
    assert.equal(await addressOf(app, 'uoa-team-design'), `https://design.acme.${BASE}`)
  })
})

test('the rule itself: one team in an organisation, counted per organisation', () => {
  const entries = [
    { organizationId: 'a', teamId: 'a1' },
    { organizationId: 'b', teamId: 'b1' },
    { organizationId: 'b', teamId: 'b2' },
  ]
  assert.deepEqual(soleTeamInOrganisation(entries, 'a'), { externalOrgId: 'a', externalTeamId: 'a1' })
  assert.equal(soleTeamInOrganisation(entries, 'b'), null)
  assert.equal(soleTeamInOrganisation(entries, 'c'), null)
  assert.equal(isSoleTeamInItsOrganisation(entries, 'a1'), true)
  assert.equal(isSoleTeamInItsOrganisation(entries, 'b1'), false)
  assert.equal(isSoleTeamInItsOrganisation(entries, 'nowhere'), false)

  const labels = { baseDomain: BASE, orgSlug: 'acme', teamSlug: 'design' }
  assert.equal(tenantTeamOrigin({ ...labels, soleInOrganisation: true }), `https://acme.${BASE}`)
  assert.equal(tenantTeamOrigin({ ...labels, soleInOrganisation: false }), `https://design.acme.${BASE}`)
})
