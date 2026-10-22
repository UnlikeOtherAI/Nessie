import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import test from 'node:test'
import { UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { resolveUoaMailboxTeamAddress } from '../src/services/uoa-mailbox-address.js'

const pair = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { authBaseUrl: 'https://uoa.example.test', sourceDomain: 'nessie.example.test',
  configUrl: 'https://nessie.example.test/config', clientSecret: 'fixture-secret', kid: 'fixture-key',
  privateKeyPem: pair.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() }
const identity = { subject: 'current-person', organizationId: 'global-org',
  teamId: 'selected-team', tokenVersion: 4, assuranceCredentialId: crypto.randomUUID() }
const input = { organizationId: 'global-org', teamId: 'selected-team', identity }
const row = { teamId: input.teamId, orgId: input.organizationId,
  name: 'Display name differs', slug: 'authoritative-team',
  orgName: 'Shared organisation', orgSlug: 'global-org-label' }
const org = { org_id: input.organizationId, teams: [input.teamId], team_directory: [row] }
const transport = (payload: unknown, status = 200) => ({ settings,
  assuranceResolver: async () => 'confidential-original-reference',
  resolveHost: async () => ['8.8.8.8'] as never,
  fetchImpl: (async (url: URL | string, init?: RequestInit) => {
    const target = new URL(url)
    assert.equal(target.pathname, '/org/me', 'never use the origin-domain namespace endpoint')
    assert.equal(target.searchParams.get('domain'), settings.sourceDomain)
    const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
    assert.ok(assertion)
    const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.active.orgId, input.organizationId)
    assert.equal(claims.active.teamId, input.teamId, 'assert the server-selected stable team reference')
    assert.equal(claims.tv, identity.tokenVersion)
    return new Response(JSON.stringify(payload), { status })
  }) as never,
})

test('signed cross-product team directory provides authoritative address labels', async () => {
  const result = await resolveUoaMailboxTeamAddress(input, transport({ org: {
    ...org, tenant_slug: 'do-not-use-this-label', originDomain: 'another-product.example',
    team_directory: [{ ...row, teamId: 'sibling-team', slug: 'sibling' }, row],
  } }))
  assert.deepEqual(result, { teamSlug: row.slug, orgSlug: row.orgSlug, teamName: row.name, orgName: row.orgName })
  assert.equal(`${result?.teamSlug}.${result?.orgSlug}.nessie.works`,
    'authoritative-team.global-org-label.nessie.works')
})

test('absent ACTIVE team membership, wrong org and missing authoritative labels refuse', async () => {
  for (const refused of [
    { ...org, teams: [] },
    { ...org, org_id: 'another-org' },
    { ...org, team_directory: [{ ...row, orgId: 'another-org' }] },
    { ...org, team_directory: [{ ...row, teamId: 'sibling-team' }] },
    { ...org, team_directory: [{ ...row, slug: '' }] },
    { ...org, team_directory: [{ ...row, orgSlug: '' }] },
  ]) assert.equal(await resolveUoaMailboxTeamAddress(input, transport({ org: refused })), null)
})

test('no subject or mismatched organisation never issues a directory request', async () => {
  const deps = { settings, fetchImpl: (async () => { throw new Error('must not request') }) as never }
  assert.equal(await resolveUoaMailboxTeamAddress({ ...input, identity: undefined }, deps), null)
  assert.equal(await resolveUoaMailboxTeamAddress({
    ...input, identity: { ...identity, tokenVersion: null },
  }, deps), null)
  assert.equal(await resolveUoaMailboxTeamAddress({ ...input, organizationId: 'another-org' }, deps), null)
  assert.equal(await resolveUoaMailboxTeamAddress({ ...input,
    identity: { ...identity, assuranceCredentialId: undefined },
  }, deps), null)
  assert.equal(await resolveUoaMailboxTeamAddress(input, { settings: null }), null)
  assert.equal(await resolveUoaMailboxTeamAddress({ ...input, teamId: 'sibling-team' }, deps), null)
})

test('upstream credential or membership refusals never fall back; outages remain retryable', async () => {
  for (const status of [401, 403, 404]) {
    assert.equal(await resolveUoaMailboxTeamAddress(input, transport({ error: 'refused' }, status)), null)
  }
  await assert.rejects(resolveUoaMailboxTeamAddress(input, transport({ error: 'outage' }, 503)),
    UoaOrgRequestUnavailableError)
})
