import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { UOA_SUBJECT_FORBIDDEN_CODE, UoaDelegatedIdentityError,
  resolveLiveEntitlementDecision, type resolveLiveEntitlementDecision as ResolveLiveDecision } from '@nessie/runtime'
import { WEBSITE_CHAT_CRM_CAPTURE_TOPIC } from '@nessie/schemas'

import {
  captureWebsiteChatVisitor,
  registerWebsiteChatCrmCaptureSubscription,
  type WebsiteChatCrmCaptureDeps,
} from '../../src/control/website-chat-crm-capture.js'
import { runDatabaseTest } from './support.js'
import {
  CONSENT_AT,
  FIRST_PAGE_URL,
  fakeDeepCrm,
  MCP_URL,
  recordingSigner,
  seedVisitor,
  TERMS_URL,
  type CaptureSeed,
  type FakeDeepCrm,
} from './website-chat-crm-fixture.js'
import { CrmCaptureRefusal, requireCrmCapturePerson } from '../../src/control/website-chat-crm-identity.js'

/**
 * The website chat's CRM capture (docs/plans/2026-10-16-website-chat/api.md →
 * Intake, step 3): a visitor who gave an email becomes a DeepCRM person as the
 * widget's CRM identity, once; a team with no CRM, a CRM identity who lost
 * their standing and a CRM that says no are recorded and never retried; an
 * outage is retried; and no line the job writes carries the visitor's email
 * or name.
 */

/** Every line any case logged: checked last for the visitor's email and name. */
const logged: Array<{ line: Record<string, unknown>; seed: CaptureSeed }> = []

type Standing = Awaited<ReturnType<ResolveLiveDecision>>
type ResolveCaptureEntitlements = NonNullable<WebsiteChatCrmCaptureDeps['resolveEntitlements']>
const uoaKeys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const uoaSettings = {
  authBaseUrl: 'https://uoa.example.test',
  clientSecret: 'website-chat-test-secret',
  configUrl: 'https://nessie.example.test/config',
  kid: 'website-chat-test-key',
  privateKeyPem: uoaKeys.privateKey.export({ format: 'pem', type: 'pkcs1' }).toString(),
  sourceDomain: 'nessie.example.test',
}

const liveDecision = (
  seed: CaptureSeed,
  status: number,
  externalTeams: readonly string[],
): ResolveCaptureEntitlements =>
  async (client, identity) => resolveLiveEntitlementDecision(client, identity, {
    settings: uoaSettings,
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (_input, init) => {
      assert.ok(new Headers(init?.headers).get('X-UOA-Subject-Assertion'),
        'stored subject is asserted to the live UOA org-read endpoint')
      return new Response(JSON.stringify({ org: {
        org_id: seed.uoa.organizationId, org_role: 'owner', teams: [...externalTeams],
      } }), { status })
    },
  })

const standing = (seed: CaptureSeed, answer: 'member' | 'left' | 'other_team' | 'unavailable'): Standing => {
  if (answer === 'left') return { status: 'denied' }
  if (answer === 'unavailable') return { status: 'unavailable' }
  return { status: 'allowed', entitlements: {
    kind: 'uoa', organizationId: seed.organizationId, organizationRole: 'owner',
    teamIds: answer === 'member' ? [seed.teamId] : [], teamRoles: {}, userId: seed.ownerId,
  } }
}

const depsFor = (seed: CaptureSeed, input: {
  deepCrm: FakeDeepCrm
  signer?: ReturnType<typeof recordingSigner>
  standing?: 'member' | 'left' | 'other_team' | 'unavailable'
  resolveEntitlements?: ResolveCaptureEntitlements
}): WebsiteChatCrmCaptureDeps & { signer: ReturnType<typeof recordingSigner>; standingReads: unknown[] } => {
  const signer = input.signer ?? recordingSigner()
  const standingReads: unknown[] = []
  return {
    prisma: seed.prisma,
    deepCrm: { identity: signer.identity, mcpUrl: MCP_URL },
    secretResolver: { resolve: async () => null },
    callTool: input.deepCrm.callTool,
    resolveEntitlements: async (client, principal) => {
      standingReads.push(principal)
      return input.resolveEntitlements
        ? input.resolveEntitlements(client, principal)
        : standing(seed, input.standing ?? 'member')
    },
    log: (line) => { logged.push({ line, seed }) },
    signer,
    standingReads,
  }
}

const capturedAt = async (seed: CaptureSeed) => (await seed.prisma.commsWebsiteChatVisitor.findUniqueOrThrow({
  where: { id: seed.visitorRowId }, select: { crmCapturedAt: true },
})).crmCapturedAt

const payloadOf = (seed: CaptureSeed) => ({ visitorRowId: seed.visitorRowId, conversationId: seed.conversationId })

const withSeed = async (input: Parameters<typeof seedVisitor>[0], run: (seed: CaptureSeed) => Promise<void>) => {
  const seed = await seedVisitor(input)
  try {
    await run(seed)
  } finally {
    await seed.cleanup()
  }
}

runDatabaseTest('a visitor with an email becomes a DeepCRM person as the CRM identity, linked and stamped once', async () => {
  await withSeed({ consent: true }, async (seed) => {
    const [owner, organization, project, team, organizationMembers, teamMembers] = await Promise.all([
      seed.prisma.user.findUniqueOrThrow({ where: { id: seed.ownerId },
        select: { email: true, displayName: true, avatarUrl: true, uoaSub: true } }),
      seed.prisma.organization.findUniqueOrThrow({ where: { id: seed.organizationId },
        select: { externalOrgId: true, name: true } }),
      seed.prisma.project.findUniqueOrThrow({ where: { id: seed.projectId },
        select: { name: true, teamId: true } }),
      seed.prisma.team.findUniqueOrThrow({ where: { id: seed.teamId },
        select: { externalOrgId: true, externalTeamId: true, name: true } }),
      seed.prisma.organizationMember.count({ where: { organizationId: seed.organizationId } }),
      seed.prisma.teamMember.count({ where: { teamId: seed.teamId } }),
    ])
    assert.deepEqual(owner, { email: null, displayName: null, avatarUrl: null, uoaSub: seed.uoa.subject })
    assert.deepEqual(organization, { externalOrgId: seed.uoa.organizationId, name: null })
    assert.deepEqual(project, { name: null, teamId: seed.teamId })
    assert.deepEqual(team, { externalOrgId: seed.uoa.organizationId,
      externalTeamId: seed.uoa.teamId, name: null })
    assert.equal(organizationMembers, 0)
    assert.equal(teamMembers, 0)
    const deepCrm = fakeDeepCrm()
    const deps = depsFor(seed, { deepCrm, resolveEntitlements: liveDecision(seed, 200, [seed.uoa.teamId]) })
    const outcome = await captureWebsiteChatVisitor(deps, payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'captured', recordId: 'rec-created', created: true, link: 'linked' })

    assert.deepEqual(deepCrm.calls.map((call) => call.tool),
      ['crm_records_query', 'crm_schema_get', 'crm_record_create', 'crm_activity_log', 'crm_note_add'])
    assert.deepEqual(deepCrm.callsTo('crm_records_query')[0], {
      object_type: 'person', filter: { attribute: 'emails', op: 'eq', value: seed.email }, limit: 10,
    })
    assert.deepEqual(deepCrm.callsTo('crm_record_create')[0], {
      object_type: 'person',
      data: { name: { full: seed.name }, emails: [seed.email], source: 'inbound' },
      reason: 'A website chat visitor gave this email',
      idempotency_key: `website-chat:${seed.visitorRowId}:person`,
    })
    assert.deepEqual(deepCrm.callsTo('crm_activity_log')[0], {
      kind: 'message', direction: 'inbound', occurred_at: seed.conversationCreatedAt.toISOString(),
      subject: 'Website chat on www.harbour-books.example', about: ['rec-created'],
      external_ref: seed.conversationId, reason: 'A website chat conversation',
      idempotency_key: `website-chat:${seed.conversationId}:activity`,
    })
    const note = deepCrm.callsTo('crm_note_add')[0]!
    assert.deepEqual(note.about, ['rec-created'])
    assert.equal(note.body,
      `Accepted the terms at ${TERMS_URL} on ${CONSENT_AT.toISOString()} from ${FIRST_PAGE_URL}.`)

    // Every call is the CRM identity's own, in the widget's UOA team; nobody else is ever signed as.
    assert.equal(deps.signer.calls.length, 5)
    for (const call of deps.signer.calls) {
      assert.deepEqual(call.identity, { subject: seed.uoa.subject, tokenVersion: 4 })
      assert.deepEqual(call.team, { externalOrgId: seed.uoa.organizationId, externalTeamId: seed.uoa.teamId })
      assert.equal(call.audience, MCP_URL)
    }
    assert.deepEqual(deps.signer.calls.map((call) => call.tool), deepCrm.calls.map((call) => call.tool))
    assert.deepEqual(deps.standingReads, [
      { organizationId: seed.organizationId, userId: seed.ownerId, allowStoredIdentity: true },
    ])

    const link = await seed.prisma.commsContactRecordLink.findFirstOrThrow({ where: { contactId: seed.contactId } })
    assert.equal(link.providerRecordId, 'rec-created')
    assert.equal(link.source, 'manual')
    assert.equal(link.linkedByUserId, seed.ownerId)
    assert.equal(link.revokedAt, null)
    const activity = await seed.prisma.commsActivity.findFirstOrThrow({
      where: { contactId: seed.contactId, kind: 'contact_record_linked' },
    })
    assert.equal(activity.actorUserId, seed.ownerId)
    assert.deepEqual(activity.detail, {
      linkId: link.id, providerRecordId: 'rec-created', via: 'website_chat', conversationId: seed.conversationId,
    })
    assert.ok(await capturedAt(seed))

    const again = await captureWebsiteChatVisitor(deps, payloadOf(seed))
    assert.deepEqual(again, { outcome: 'skipped', reason: 'already_captured' })
    assert.equal(deepCrm.calls.length, 5, 'a second delivery calls nothing')
    assert.equal(await seed.prisma.commsContactRecordLink.count({ where: { contactId: seed.contactId } }), 1)
  })
})

runDatabaseTest('the canonical stored-subject read enforces current team membership and retries UOA outage', async () => {
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm()
    const deps = depsFor(seed, { deepCrm, resolveEntitlements: liveDecision(seed, 200, []) })
    assert.deepEqual(await captureWebsiteChatVisitor(deps, payloadOf(seed)), {
      outcome: 'refused', reason: 'identity_lost', code: null,
    })
    assert.equal(deepCrm.calls.length, 0)
    assert.equal(await capturedAt(seed), null)
    assert.deepEqual(deps.standingReads, [
      { organizationId: seed.organizationId, userId: seed.ownerId, allowStoredIdentity: true },
    ])
  })
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm()
    const deps = depsFor(seed, { deepCrm, resolveEntitlements: liveDecision(seed, 503, [seed.uoa.teamId]) })
    await assert.rejects(captureWebsiteChatVisitor(deps, payloadOf(seed)), /could not confirm/)
    assert.equal(deepCrm.calls.length, 0)
    assert.equal(await capturedAt(seed), null)
    assert.equal(logged.at(-1)!.line.event, 'website_chat.crm_capture.retry')
    assert.equal(logged.at(-1)!.line.cause, 'uoa_unavailable')
  })
})

runDatabaseTest('a local organization admin without exact-team membership cannot become the CRM identity', async (t) => {
  const prisma = new PrismaClient()
  let organizationId: string | null = null
  let userId: string | null = null
  t.after(async () => {
    if (organizationId) await prisma.organization.delete({ where: { id: organizationId } })
    if (userId) await prisma.user.delete({ where: { id: userId } })
    await prisma.$disconnect()
  })

  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `CRM local ${suffix}` } })
  organizationId = organization.id
  const user = await prisma.user.create({ data: {
    email: `crm-local-${suffix}@example.test`, displayName: 'Local organization owner',
  } })
  userId = user.id
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'owner' } })
  await prisma.organizationPrincipal.create({ data: {
    organizationId: organization.id, userId: user.id, uoaSub: null,
  } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Other team anchor' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Other team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })

  await assert.rejects(
    requireCrmCapturePerson(prisma, { organizationId: organization.id, teamId: team.id, userId: user.id },
      (client, input) => resolveLiveEntitlementDecision(client, input, { uoaConfigured: false })),
    (error: unknown) => error instanceof CrmCaptureRefusal && error.reason === 'identity_lost',
  )
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id, userId: user.id } }), 0)
})

runDatabaseTest('a person DeepCRM already holds under the email is reused, and a tenant without a source choice gets none', async () => {
  await withSeed({ name: null }, async (seed) => {
    const deepCrm = fakeDeepCrm({ existing: { id: 'rec-existing', email: seed.email, name: 'Zdeňka N.' } })
    const outcome = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'captured', recordId: 'rec-existing', created: false, link: 'linked' })
    assert.deepEqual(deepCrm.calls.map((call) => call.tool), ['crm_records_query', 'crm_activity_log'],
      'nothing is created, and no note is written without accepted terms')
    assert.equal((await seed.prisma.commsContactRecordLink.findFirstOrThrow({
      where: { contactId: seed.contactId },
    })).providerRecordId, 'rec-existing')
  })
  await withSeed({ name: null }, async (seed) => {
    const deepCrm = fakeDeepCrm({ withSource: false })
    await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    const local = seed.email.split('@')[0]!
    assert.deepEqual(deepCrm.callsTo('crm_record_create')[0]!.data, { name: { full: local }, emails: [seed.email] },
      'no name given: the email\'s local part; no source attribute: none written')
  })
})

runDatabaseTest('a team with no CRM chosen makes no call and stamps nothing', async () => {
  await withSeed({ crm: null }, async (seed) => {
    const deepCrm = fakeDeepCrm()
    const deps = depsFor(seed, { deepCrm })
    assert.deepEqual(await captureWebsiteChatVisitor(deps, payloadOf(seed)), { outcome: 'skipped', reason: 'no_crm' })
    assert.equal(deepCrm.calls.length, 0)
    assert.equal(deps.signer.calls.length, 0)
    assert.equal(await capturedAt(seed), null)
  })
})

runDatabaseTest('a CRM identity who left the organisation or the team is refused with no call, and not retried', async () => {
  for (const answer of ['left', 'other_team'] as const) {
    await withSeed({ consent: true }, async (seed) => {
      const deepCrm = fakeDeepCrm()
      const deps = depsFor(seed, { deepCrm, standing: answer })
      const outcome = await captureWebsiteChatVisitor(deps, payloadOf(seed))
      assert.deepEqual(outcome, { outcome: 'refused', reason: 'identity_lost', code: null })
      assert.equal(deepCrm.calls.length, 0)
      assert.equal(deps.signer.calls.length, 0)
      assert.equal(await capturedAt(seed), null)
      assert.equal(await seed.prisma.commsContactRecordLink.count({ where: { contactId: seed.contactId } }), 0)
      const line = logged.at(-1)!.line
      assert.equal(line.event, 'website_chat.crm_capture.refused')
      assert.equal(line.reason, 'identity_lost')
      assert.equal(line.step, 'standing')
    })
  }
})

runDatabaseTest('UOA refusing to sign as the CRM identity is a refusal, not a retry', async () => {
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm()
    const signer = recordingSigner({ refuse: new UoaDelegatedIdentityError(
      'UOA_TOKEN_EXCHANGE_FAILED', 'UOA refused the subject', { kind: 'refused', status: 403, code: UOA_SUBJECT_FORBIDDEN_CODE },
    ) })
    const outcome = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm, signer }), payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'refused', reason: 'identity_refused', code: null })
    assert.equal(deepCrm.calls.length, 0, 'nothing reaches DeepCRM unsigned')
    assert.equal(await capturedAt(seed), null)
  })
})

runDatabaseTest('a DeepCRM or UOA outage throws, so the queue retries it', async () => {
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm({ outage: 'crm_record_create' })
    await assert.rejects(captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed)), /did not answer/)
    assert.equal(await capturedAt(seed), null)
    assert.equal(await seed.prisma.commsContactRecordLink.count({ where: { contactId: seed.contactId } }), 0)
    assert.equal(logged.at(-1)!.line.cause, 'unavailable')
    assert.equal(logged.at(-1)!.line.step, 'person')

    const later = fakeDeepCrm()
    const retried = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm: later }), payloadOf(seed))
    assert.equal(retried.outcome, 'captured', 'the retry finishes the capture')
  })
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm()
    await assert.rejects(captureWebsiteChatVisitor(depsFor(seed, { deepCrm, standing: 'unavailable' }), payloadOf(seed)),
      /could not confirm/)
    assert.equal(deepCrm.calls.length, 0, 'an unknown standing is never read as yes')
  })
})

runDatabaseTest('a DeepCRM policy refusal is recorded and not retried', async () => {
  await withSeed({ consent: true }, async (seed) => {
    const deepCrm = fakeDeepCrm({ refuse: { tool: 'crm_record_create', code: 'POLICY_DENIED' } })
    const outcome = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'refused', reason: 'crm_refused', code: 'POLICY_DENIED' })
    assert.deepEqual(deepCrm.calls.map((call) => call.tool), ['crm_records_query', 'crm_schema_get', 'crm_record_create'])
    assert.equal(await capturedAt(seed), null)
    assert.equal(await seed.prisma.commsContactRecordLink.count({ where: { contactId: seed.contactId } }), 0)
    const line = logged.at(-1)!.line
    assert.equal(line.event, 'website_chat.crm_capture.refused')
    assert.equal(line.code, 'POLICY_DENIED')
    assert.equal(line.step, 'person')
  })
})

runDatabaseTest('the subscription settles a refusal and throws an outage back to the queue', async () => {
  await withSeed({}, async (seed) => {
    const handlers: Array<(job: { payload: unknown }) => Promise<void>> = []
    const subscribe = ((topic: string, handler: (job: { payload: unknown }) => Promise<void>) => {
      assert.equal(topic, WEBSITE_CHAT_CRM_CAPTURE_TOPIC)
      handlers.push(handler)
      return { stop: () => undefined }
    }) as unknown as Parameters<typeof registerWebsiteChatCrmCaptureSubscription>[0]['subscribe']
    const refusing = depsFor(seed, { deepCrm: fakeDeepCrm({ refuse: { tool: 'crm_records_query', code: 'POLICY_DENIED' } }) })
    registerWebsiteChatCrmCaptureSubscription({ ...refusing, subscribe, abortSignal: new AbortController().signal })
    await handlers[0]!({ payload: payloadOf(seed) })
    const failing = depsFor(seed, { deepCrm: fakeDeepCrm({ outage: 'crm_records_query' }) })
    registerWebsiteChatCrmCaptureSubscription({ ...failing, subscribe, abortSignal: new AbortController().signal })
    await assert.rejects(handlers[1]!({ payload: payloadOf(seed) }))
  })
})

runDatabaseTest('no line the capture writes carries the visitor\'s email or name', () => {
  assert.ok(logged.length >= 8, 'every case above logged')
  for (const { line, seed } of logged) {
    const text = JSON.stringify(line)
    assert.ok(!text.includes(seed.email), 'no email')
    assert.ok(!text.includes(seed.email.split('@')[0]!), 'not even its local part')
    if (seed.name) assert.ok(!text.includes(seed.name) && !text.includes('Zdeňka'), 'no name')
  }
  return Promise.resolve()
})
