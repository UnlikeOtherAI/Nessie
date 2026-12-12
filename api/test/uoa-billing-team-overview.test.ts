import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { BillingCapabilitiesV2, BillingTeamOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
type TeamReader = Extract<BillingCapabilitiesV2, { access: 'team_reader' }>
import { getUoaBillingAuthority, getUoaBillingTeamOverview } from '../src/services/uoa-billing-authority.js'
import { capabilityFromUoaOrganisation } from '../src/services/uoa-billing-capability.js'
import { registerBillingOrganisationRoutes } from '../src/routes/billing-organisation.js'
import { billingAuthority, teamOverview } from './uoa-billing-authority-fixtures.js'
import { actorContext, env, prisma, subjectBody } from './uoa-billing-statement-fixtures.js'

test('team-only authority exposes a reader but no organisation financial permission', () => {
  for (const access of ['organisation_manager', 'team_reader', 'none'] as const) {
    const result = capabilityFromUoaOrganisation(billingAuthority(access), 7)
    assert.equal(result.canManageBilling, access === 'organisation_manager')
    assert.equal(result.canReadStatement, access === 'organisation_manager')
    assert.equal(result.canReadTeamUsage, access === 'team_reader')
  }
})

test('team overview preserves the canonical upstream access refusal', async () => {
  const fetchImpl: typeof fetch = async (input) => new URL(String(input)).pathname.endsWith('/capabilities')
    ? Response.json(billingAuthority('team_reader'))
    : Response.json({ code: 'BILLING_TEAM_ACCESS_REQUIRED' }, { status: 403 })
  await assert.rejects(getUoaBillingTeamOverview(prisma() as never, actorContext as never, undefined,
    { env, fetchImpl }), { code: 'BILLING_TEAM_ACCESS_REQUIRED', statusCode: 403 })
})

test('team usage uses the exact selected-team lifecycle actor and rechecks current access', async () => {
  const calls: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname
    calls.push(path)
    const headers = new Headers(init?.headers)
    assert.equal(headers.get('x-uoa-app-key'), env.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
    if (path.endsWith('/capabilities')) {
      assert.equal(headers.get('x-uoa-billing-authority-protocol'), '1.0.0')
      return Response.json(billingAuthority('team_reader'))
    }
    assert.equal(path, '/billing/v1/team/overview')
    assert.deepEqual(JSON.parse(String(init?.body)), { ...subjectBody, billing_month: '2026-11' })
    const actor = JSON.parse(Buffer.from(headers.get('x-uoa-actor')!.split('.')[1]!, 'base64url').toString())
    assert.equal(actor.team_id, 'uoa-team')
    assert.equal(actor.financial_scope, undefined)
    return Response.json(teamOverview())
  }
  const result = await getUoaBillingTeamOverview(prisma() as never, actorContext as never, '2026-11', { env, fetchImpl })
  assert.equal(result.team.id, 'uoa-team')
  assert.deepEqual(calls, ['/billing/v1/organisation/capabilities', '/billing/v1/team/overview',
    '/billing/v1/organisation/capabilities'])
})

test('capability refuses foreign team scopes, redirected request subjects, and schema1 fallback', async () => {
  for (const mutation of [
    (value: TeamReader) => { value.team_scope.team_id = 'another-team' },
    (value: TeamReader) => { value.overview_request.body.user_id = 'another-user' },
    (value: TeamReader) => { value.overview_request.body.billing_month = '2025-01' },
    (value: TeamReader) => { Object.assign(value, { schema_version: 1 }) },
    (value: TeamReader) => { Object.assign(value, { financial_scope: {} }) },
  ]) {
    const value = billingAuthority('team_reader')
    mutation(value as TeamReader)
    await assert.rejects(getUoaBillingAuthority(prisma() as never, actorContext as never,
      { env, fetchImpl: async () => Response.json(value) }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  }
})

test('team overview refuses another team, another product, wrong month and extra financial data', async () => {
  for (const mutation of [
    (value: BillingTeamOverviewV1) => { value.subject.team_id = 'another-team' },
    (value: BillingTeamOverviewV1) => { value.team_scope.team_id = 'another-team' },
    (value: BillingTeamOverviewV1) => { value.team.id = 'another-team' },
    (value: BillingTeamOverviewV1) => { value.product.identifier = 'another-product' },
    (value: BillingTeamOverviewV1) => { value.period.month = '2025-01' },
    (value: BillingTeamOverviewV1) => { Object.assign(value, { wallet_balance: '999' }) },
  ]) {
    const value = teamOverview()
    mutation(value)
    await assert.rejects(getUoaBillingTeamOverview(prisma() as never, actorContext as never, '2026-11', {
      env, fetchImpl: async (input) => Response.json(String(input).endsWith('/capabilities')
        ? billingAuthority('team_reader') : value),
    }), { code: 'UOA_BILLING_RESPONSE_INVALID' })
  }
})

test('revocation between team read and publication discards the result', async () => {
  let checks = 0
  await assert.rejects(getUoaBillingTeamOverview(prisma() as never, actorContext as never, undefined, {
    env, fetchImpl: async (input) => Response.json(String(input).endsWith('/capabilities')
      ? billingAuthority(++checks === 1 ? 'team_reader' : 'none') : teamOverview()),
  }), { code: 'BILLING_TEAM_ACCESS_REQUIRED' })
})

test('a non-reader never reaches the team data endpoint', async () => {
  for (const access of ['none', 'organisation_manager'] as const) {
    let reads = 0
    await assert.rejects(getUoaBillingTeamOverview(prisma() as never, actorContext as never, undefined, {
      env, fetchImpl: async (input) => {
        reads++
        assert.ok(String(input).endsWith('/capabilities'))
        return Response.json(billingAuthority(access))
      },
    }), { code: 'BILLING_TEAM_ACCESS_REQUIRED' })
    assert.equal(reads, 1)
  }
})

test('pending team usage has no numeric payload while independent history remains readable', async () => {
  const value = teamOverview()
  const pending = { state: 'pending_reconciliation', code: 'BILLING_TEAM_USAGE_PENDING', message: 'Awaiting proof.' }
  Object.assign(value.sections, { recorded_credit_usage: pending })
  const deps = { env, fetchImpl: async (input: string | URL | Request) =>
    Response.json(String(input).endsWith('/capabilities') ? billingAuthority('team_reader') : value) }
  const result = await getUoaBillingTeamOverview(prisma() as never, actorContext as never, undefined, deps)
  assert.equal(result.sections.recorded_credit_usage.state, 'pending_reconciliation')
  assert.equal(result.sections.retained_credits.state, 'confirmed')
  Object.assign(pending, { data: { recorded_usage: '0' } })
  await assert.rejects(getUoaBillingTeamOverview(prisma() as never, actorContext as never, undefined, deps),
    { code: 'UOA_BILLING_RESPONSE_INVALID' })
})

test('team overview route is read-only and rejects client-controlled subjects before upstream work', async () => {
  const calls: string[] = []
  const app = Fastify({ logger: false })
  registerBillingOrganisationRoutes(app, { prisma: prisma(), requireActorContext: () => actorContext } as never, {
    env, fetchImpl: async (input) => {
      calls.push(String(input))
      return Response.json(String(input).endsWith('/capabilities') ? billingAuthority('team_reader') : teamOverview())
    },
  })
  try {
    const refused = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/billing/team-overview?team_id=other' })
    assert.equal(refused.statusCode, 400)
    assert.equal(calls.length, 0)
    const result = await app.inject({ method: 'GET', url: '/api/v1/billing-platform/billing/team-overview?month=2026-11' })
    assert.equal(result.statusCode, 200, result.body)
    assert.equal(result.headers['cache-control'], 'private, no-store')
    assert.equal((await app.inject({ method: 'POST', url: '/api/v1/billing-platform/billing/team-overview', payload: {} })).statusCode, 404)
  } finally { await app.close() }
})
