import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { settings } from './support/tenant-host-live-fixture.js'
import { issueBrowserHandoffFor, issueTeamAddressHandoff, readHandoffTarget,
  type BrowserHandoffDeps } from '../src/services/browser-handoff.js'
import { matchesLiveTenantHandoff, verifyTenantSessionHandoff } from '../src/services/tenant-session-handoff.js'
import { withTeamInterfaces } from './support/team-interface-fakes.js'

const SECRET = 'browser-handoff-test-secret'
const SESSION = {
  accountSlot: '0123456789abcdef', familyId: '11111111-1111-4111-8111-111111111111',
  sessionId: '22222222-2222-4222-8222-222222222222', tokenVersion: 3,
  userId: '33333333-3333-4333-8333-333333333333',
}
const IDENTITY = { subject: 'person', organizationId: 'org-acme', teamId: 'team-design', tokenVersion: 1 }
const ACTOR = { identity: IDENTITY, organizationId: 'local-org', userId: SESSION.userId }

type Options = { teams?: string[]; unavailable?: boolean }
const depsFor = (options: Options = {}): BrowserHandoffDeps & { calls: string[] } => {
  const calls: string[] = []
  const teams = options.teams ?? ['design']
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })
  const fetchImpl = async (url: URL) => {
    calls.push(url.pathname)
    if (options.unavailable) return json(503, {})
    if (url.pathname === '/org/me') {
      return json(200, { org: { org_id: 'org-acme', org_role: 'member', teams: teams.map(t => `team-${t}`),
        team_roles: Object.fromEntries(teams.map(t => [`team-${t}`, 'member'])),
        team_directory: teams.map(t => ({ orgId: 'org-acme', teamId: `team-${t}`, name: t, orgName: 'Acme' })) } })
    }
    if (url.pathname === '/domain/organisations/resolve' && url.searchParams.get('org') === 'acme') {
      return json(200, { ok: true, org_id: 'org-acme', org_name: 'Acme', org_slug: 'acme' })
    }
    const slug = url.searchParams.get('team')
    if (url.pathname === '/domain/teams/resolve' && url.searchParams.get('org') === 'acme'
      && (slug === 'design' || slug === 'research' || slug === 'private')) {
      return json(200, { ok: true, team_id: `team-${slug}`, org_id: 'org-acme' })
    }
    const address = /^\/domain\/teams\/team-(design|research|assets)\/address$/.exec(url.pathname)
    if (address) return json(200, { ok: true, team_slug: address[1], org_slug: 'acme', team_name: 'T', org_name: 'A' })
    return json(404, { error: 'NOT_FOUND' })
  }
  const transport = { fetchImpl: fetchImpl as never, resolveHost: (async () => ['93.184.216.34']) as never }
  return {
    calls, allowedCorsOrigins: new Set(['https://app.nessie.test']), authSecret: SECRET, mode: 'selfHosted',
    prisma: withTeamInterfaces({}) as PrismaClient, teamHostBaseDomain: 'nessie.test',
    rosterDeps: transport, directoryDeps: { ...transport, settings },
  }
}

const proofOf = (url: string) => {
  const parsed = new URL(url)
  const fragment = new URLSearchParams(parsed.hash.slice(1))
  return { parsed, fragment, proof: verifyTenantSessionHandoff(fragment.get('nessie-handoff') ?? '', SECRET,
    parsed.origin) }
}

test('a held team path answers its own address with a proof that names the verified team', async () => {
  const deps = depsFor({ teams: ['design', 'research'] })
  const answer = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://acme.nessie.test/design/channels/abc?view=thread#message-9' }, deps)
  assert.ok(answer)
  const { parsed, fragment, proof } = proofOf(answer.url)
  assert.equal(`${parsed.origin}${parsed.pathname}${parsed.search}`,
    'https://acme.nessie.test/design/channels/abc?view=thread')
  assert.equal(fragment.get('fragment'), 'message-9', 'the original hash survives as fragment=')
  assert.deepEqual(proof?.team, { externalOrgId: 'org-acme', externalTeamId: 'team-design' })
  assert.equal(proof?.teamPath, '/design', 'the team hint is signed for this path prefix')
  assert.equal(proof?.familyId, SESSION.familyId)
  assert.equal(proof?.sessionId, SESSION.sessionId)
  assert.equal(proof?.accountSlot, SESSION.accountSlot)
  assert.equal(proof?.tokenVersion, SESSION.tokenVersion)
  assert.equal(verifyTenantSessionHandoff(fragment.get('nessie-handoff')!, SECRET, 'https://app.nessie.test'), null,
    'the proof is bound to the target origin')
})

test('a team host, a sole-team organisation root and a portal root carry what was verified', async () => {
  const host = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://design.acme.nessie.test/channels' }, depsFor())
  assert.deepEqual(proofOf(host!.url).proof?.team, { externalOrgId: 'org-acme', externalTeamId: 'team-design' })
  assert.equal(proofOf(host!.url).proof?.teamPath, null, 'a team hostname needs no path prefix')
  const sole = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://acme.nessie.test/' }, depsFor())
  assert.deepEqual(proofOf(sole!.url).proof?.team, { externalOrgId: 'org-acme', externalTeamId: 'team-design' })
  assert.equal(proofOf(sole!.url).proof?.teamPath, '', 'an organisation root is not a named team path')
  const portal = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://acme.nessie.test/' }, depsFor({ teams: ['design', 'research'] }))
  const portalProof = proofOf(portal!.url).proof
  assert.ok(portalProof, 'the portal is held: the organisation is verified')
  assert.equal(portalProof.team, undefined, 'several teams name no team')
})

test('unheld, malformed, foreign and unverifiable targets answer nothing rather than an error', async () => {
  for (const [targetUrl, options] of [
    ['https://acme.nessie.test/private/channels', {}],
    ['https://private.acme.nessie.test/channels', {}],
    ['https://other.nessie.test/', {}],
    ['https://acme.nessie.test/assets/index.js', {}],
    ['https://acme.nessie.test/Not_A-Label/x', {}],
    ['http://acme.nessie.test/design', {}],
    ['https://person:secret@acme.nessie.test/design', {}],
    ['https://attacker.test/design', {}],
    ['javascript:alert(1)', {}],
    ['not a url', {}],
    [`https://acme.nessie.test/design/${'x'.repeat(4096)}`, {}],
    ['https://acme.nessie.test/design/channels', { unavailable: true }],
  ] as const) {
    const answer = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR, targetUrl }, depsFor(options))
    assert.equal(answer, null, targetUrl.slice(0, 80))
  }
  const deps = depsFor()
  assert.equal(await issueBrowserHandoffFor({ session: SESSION, actor: { ...ACTOR, identity: undefined },
    targetUrl: 'https://acme.nessie.test/design' }, deps), null, 'only a UOA session is answered')
  assert.deepEqual(deps.calls, [], 'a non-UOA session asks UOA nothing')
})

test('an explicitly allowed non-tenant origin is a target without a team', async () => {
  const answer = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://app.nessie.test/channels' }, depsFor())
  const { proof } = proofOf(answer!.url)
  assert.ok(proof)
  assert.equal(proof.team, undefined)
  assert.equal(readHandoffTarget('https://app.nessie.test/x', depsFor(), { originOnly: true }), null,
    'the origin-only form takes the exact origin text')
})

test('a switched team answers its path address on /channels with a proof for the session it names', async () => {
  const team = { externalOrgId: 'org-acme', externalTeamId: 'team-research' }
  const answer = await issueTeamAddressHandoff({ session: SESSION, team }, depsFor())
  const { parsed, proof } = proofOf(answer!.url)
  assert.equal(`${parsed.origin}${parsed.pathname}`, 'https://acme.nessie.test/research/channels')
  assert.deepEqual(proof?.team, team)
  assert.equal(proof?.teamPath, '/research')
  assert.equal(proof?.familyId, SESSION.familyId)
  assert.equal(await issueTeamAddressHandoff({ session: SESSION,
    team: { externalOrgId: 'org-acme', externalTeamId: 'team-missing' } }, depsFor()), null, 'no address, no field')
  assert.equal(await issueTeamAddressHandoff({ session: SESSION,
    team: { externalOrgId: 'org-acme', externalTeamId: 'team-assets' } }, depsFor()), null,
  'a slug with no path address answers nothing')
  assert.equal(await issueTeamAddressHandoff({ session: SESSION, team }, { ...depsFor(),
    teamHostBaseDomain: undefined }), null)
})

test('a proof minted for session A cannot be redeemed with session B\'s cookie', async () => {
  const answer = await issueBrowserHandoffFor({ session: SESSION, actor: ACTOR,
    targetUrl: 'https://acme.nessie.test/design/channels' }, depsFor())
  const { proof } = proofOf(answer!.url)
  const live = (record: Partial<typeof SESSION>) => ({
    refreshToken: { findUnique: async () => ({ ...SESSION, ...record }), findFirst: async () => ({ id: 'live' }) },
    authSession: { findUnique: async () => ({ revokedAt: null }) },
    user: { findUnique: async () => ({ tokenVersion: SESSION.tokenVersion }) },
  }) as unknown as PrismaClient
  assert.equal(await matchesLiveTenantHandoff(live({}), proof!, 'cookie-a'), true)
  for (const other of [{ sessionId: '44444444-4444-4444-8444-444444444444' },
    { familyId: '44444444-4444-4444-8444-444444444444' }, { userId: '44444444-4444-4444-8444-444444444444' }]) {
    assert.equal(await matchesLiveTenantHandoff(live(other), proof!, 'cookie-b'), false)
  }
})
