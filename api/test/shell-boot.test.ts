import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { MeResponseSchema, parseOrganizationId, type ShellBoot } from '@nessie/schemas'
import { registerShellBootRoute, ShellBootReadError, type ShellBootOperations } from '../src/routes/shell-boot.js'
import { shellBootFailureOf } from '../src/routes/shell-boot-operations.js'
import { CurrentOrganizationNotFoundError } from '../src/routes/organizations.js'
import { SiteAgentPilotOriginError } from '../src/routes/site-agent-pilot.js'
import type { RouteDeps } from '../src/routes/types.js'
import { registerBillingAccessHook } from '../src/lib/billing-access-hook.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, BillingAccess } from '@nessie/schemas'
import { shellBootEndpointOptions } from './support/shell-boot-route-options.js'
import { createUoaOrgMeRequestScope } from '@nessie/runtime'
import { attachRequestUoaRead, retireRequestUoaRead } from '../src/services/request-uoa-read.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerApiErrorReporting } from '../src/lib/error-reporting.js'
import * as Sentry from '@sentry/node'

const id = '10000000-0000-4000-8000-000000000001'
const actor = { actor: { actorId: id, actorType: 'user', roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'boot' } }
const boot: ShellBoot = {
  me: MeResponseSchema.parse({ user: { id, email: 'reader@example.test', displayName: 'Reader',
    roleIds: ['owner'], superAdmin: false, preferences: {} },
  context: { organizationId: id, projectId: id, teamId: id, bootstrapMode: false },
  session: { sessionId: id, issuedAt: '2026-10-15T12:00:00.000Z', expiresAt: '2050-01-01T00:00:00.000Z' },
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false }, memberships: [] }),
  organization: { id: parseOrganizationId(id), name: 'Fixture', role: 'owner',
    logoAttachmentId: null, stripImageMetadata: true, nameManagedExternally: false,
    administration: { status: 'allowed' }, theme: null },
  themes: { themes: [], effectiveDefault: 'nessie', organizationDefault: null, teamDefault: null,
    canManageOrganization: false, canManageTeam: false },
  billingAccess: null, tenantTeam: { team: null }, siteAgentPilot: { enabled: false, canTeach: false },
}

test('boot preserves fixed endpoint messages for typed marker errors', () => {
  assert.deepEqual(shellBootFailureOf(new ShellBootReadError('organization', new CurrentOrganizationNotFoundError())), {
    status: 404, code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found',
  })
  assert.deepEqual(shellBootFailureOf(new ShellBootReadError('siteAgentPilot', new SiteAgentPilotOriginError())), {
    status: 403, code: 'ORIGIN_FORBIDDEN', message: 'Use the configured Nessie application.',
  })
  assert.equal(shellBootFailureOf(new ShellBootReadError('siteAgentPilot', new Error('unknown'))), null)
})

test('boot calls all six existing operations once under one actor, with host and team intact', async () => {
  const app = Fastify()
  const scope = createUoaOrgMeRequestScope()
  attachRequestUoaRead(actor as AuthorizedActionContext, scope)
  let admissions = 0
  const calls: string[] = []
  const operations = Object.fromEntries(Object.entries(boot).map(([key, answer]) => [key, async (read: {
    actor: unknown; host?: string; team?: string; ip: string; uoaReadScope?: unknown
  }) => {
    calls.push(key)
    assert.equal(read.actor, actor)
    assert.equal(read.uoaReadScope, scope)
    assert.equal(read.host, 'fixture.nessie.works')
    assert.equal(read.team, 'design')
    assert.equal(typeof read.ip, 'string')
    return answer
  }])) as ShellBootOperations
  registerShellBootRoute(app, { authenticateRequest: async () => {
    admissions += 1
    return { actorContext: actor, authority: 'selected-team' }
  },
    requireUserActor: () => true } as unknown as RouteDeps,
    operations, { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Held' })
  try {
    const response = await app.inject('/api/shell/boot?host=fixture.nessie.works&team=design')
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data, boot)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.deepEqual(calls.sort(), Object.keys(boot).sort())
    assert.equal(admissions, 1)
  } finally { retireRequestUoaRead(actor as AuthorizedActionContext); await app.close() }
})

test('a payment hold preserves identity and billing answers and refuses all protected boot members', async () => {
  const held = { schema_version: 1, generated_at: new Date().toISOString(),
    subject: { product: 'nessie', organisation_id: id, team_id: id, user_id: id }, can_manage_billing: false,
    access: { allowed: false, status: 'payment_required', deadline: null }, consumables: { available: false } } as BillingAccess
  const heldActor = { ...actor, actionContext: { ...actor.actionContext,
    uoaIdentity: { subject: id, organizationId: id, teamId: id } } } as AuthorizedActionContext
  const app = Fastify()
  app.addHook('preHandler', async (request) => { request.actorContext = heldActor })
  registerBillingAccessHook(app, {} as PrismaClient, { readAccess: async () => held })
  const refusal = { status: 402 as const, code: 'BILLING_ACCESS_REQUIRED' as const,
    message: 'Nessie is paused for this organisation. Ask an organisation admin to restore access.' }
  const operations = Object.fromEntries(Object.entries({ ...boot, billingAccess: held })
    .map(([key, value]) => [key, async () => {
      assert.ok(!['themes', 'tenantTeam', 'siteAgentPilot'].includes(key), 'held boot must not run a protected operation')
      return value
    }])) as ShellBootOperations
  // The actual route installers supply the options; this test cannot silently
  // keep an outdated copy when an endpoint's authority changes.
  const options = shellBootEndpointOptions()
  const paths = { me: '/api/auth/me', organization: '/api/organizations/current',
    billingAccess: '/api/billing/access', themes: '/api/themes', tenantTeam: '/api/hosts/team',
    siteAgentPilot: '/api/site-agent/pilot' } as const
  for (const [key, path] of Object.entries(paths)) {
    assert.ok(options.has(path), path)
    const config = options.get(path)
    app.get(path, { config }, async () => ({ data: key === 'billingAccess' ? held : boot[key as keyof ShellBoot] }))
  }
  registerShellBootRoute(app, { authenticateRequest: async () => ({ actorContext: heldActor, authority: 'selected-team' }),
    requireUserActor: () => true } as unknown as RouteDeps, operations, refusal)
  try {
    const composite = await app.inject('/api/shell/boot')
    assert.equal(composite.statusCode, 200, composite.body)
    const answer = composite.json().data
    for (const [key, path] of Object.entries(paths)) {
      const single = await app.inject(path)
      if (single.statusCode === 200) {
        assert.deepEqual(answer[key], single.json().data, key)
      } else {
        assert.equal(single.statusCode, 402, key)
        assert.equal(Object.hasOwn(answer, key), false, key)
        assert.deepEqual(answer.refusals[key], { status: single.statusCode, ...single.json().error }, key)
      }
    }
  } finally { await app.close() }
})

test('boot does not disclose any member without selected-team admission', async () => {
  for (const missing of [true, false]) {
    const app = Fastify()
    let reads = 0
    const operations = Object.fromEntries(Object.entries(boot).map(([key, value]) => [key, async () => {
      reads += 1
      return value
    }])) as ShellBootOperations
    registerShellBootRoute(app, { authenticateRequest: async (_request, reply) => {
      if (missing) {
        reply?.code(401).send({ error: { code: 'AUTH_REQUIRED', message: 'Authentication required' } })
        return null
      }
      return { authority: 'organization', selectedTeamAdmitted: false, actorContext: actor }
    }, requireUserActor: () => true } as unknown as RouteDeps,
    operations, { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Held' })
    try {
      const response = await app.inject('/api/shell/boot')
      assert.equal(response.statusCode, 401, response.body)
      assert.equal(reads, 0)
    } finally { await app.close() }
  }
})

test('an unknown member fault reports once through the global path and leaves other members usable', async () => {
  const events: Sentry.Event[] = []
  const logs: Array<{ reqId?: string; msg?: string }> = []
  const client = Sentry.init({ dsn: 'https://public@example.com/1', defaultIntegrations: false,
    transport: () => ({ send: async (envelope) => {
      for (const [header, payload] of envelope[1]) if (header.type === 'event') events.push(payload as Sentry.Event)
      return { statusCode: 200 }
    }, flush: async () => true }) })
  const app = Fastify({ genReqId: () => 'boot-member-request', logger: { level: 'error',
    stream: { write: (line: string) => { logs.push(JSON.parse(line)) } } } })
  registerApiErrorHandler(app)
  registerApiErrorReporting(app)
  const fault = Object.assign(new Error('private-marker-must-not-reach-the-client'), {
    statusCode: 503, code: 'PRIVATE_CODE',
  })
  app.get('/api/site-agent/pilot', async () => { throw fault })
  const operations = Object.fromEntries(Object.entries(boot).map(([key, value]) => [key, async () => {
    if (key === 'siteAgentPilot') throw fault
    return value
  }])) as ShellBootOperations
  registerShellBootRoute(app, { authenticateRequest: async () => ({ actorContext: actor, authority: 'selected-team' }),
    requireUserActor: () => true } as unknown as RouteDeps,
  operations, { status: 402, code: 'BILLING_ACCESS_REQUIRED', message: 'Held' })
  try {
    const single = await app.inject('/api/site-agent/pilot')
    await Sentry.flush(2000)
    assert.equal(single.statusCode, 500)
    assert.equal(events.length, 1)
    const event = events[0]
    events.length = 0
    logs.length = 0
    const response = await app.inject('/api/shell/boot')
    await Sentry.flush(2000)
    assert.equal(response.statusCode, 200, response.body)
    const answer = response.json().data
    for (const key of ['me', 'organization', 'themes', 'billingAccess', 'tenantTeam'] as const) {
      assert.deepEqual(answer[key], boot[key], key)
    }
    assert.equal(Object.hasOwn(answer, 'siteAgentPilot'), false)
    assert.deepEqual(answer.refusals.siteAgentPilot, { status: single.statusCode, ...single.json().error })
    assert.ok(!response.body.includes('private-marker'))
    assert.ok(!response.body.includes('PRIVATE_CODE'))
    assert.equal(logs.length, 1)
    assert.equal(logs[0].msg, 'Unhandled error in request handler')
    assert.equal(logs[0].reqId, 'boot-member-request')
    assert.equal(events.length, 1)
    assert.equal(events[0].message, event.message)
    assert.equal(events[0].extra?.requestId, logs[0].reqId)
    assert.equal(events[0].tags?.['http.status_code'], 500)
  } finally { await app.close(); await client?.close() }
})
