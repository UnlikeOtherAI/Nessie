import assert from 'node:assert/strict'

import { UOA_SUBJECT_FORBIDDEN_CODE, UoaDelegatedIdentityError, type resolveLiveEntitlementDecision } from '@nessie/runtime'
import {
  COMMS_ATTENTION_ALERT_TOPIC,
  CommsAttentionAlertJobPayloadSchema,
  WEBSITE_CHAT_CRM_CAPTURE_TOPIC,
} from '@nessie/schemas'

import { buildCommsAttentionPush, writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import {
  captureWebsiteChatVisitor,
  registerWebsiteChatCrmCaptureSubscription,
  type WebsiteChatCrmCaptureDeps,
} from '../../src/control/website-chat-crm-capture.js'
import { runDatabaseTest } from './support.js'
import {
  CONSENT_AT,
  CONSENT_TEXT,
  FIRST_PAGE_URL,
  fakeDeepCrm,
  MCP_URL,
  recordingSigner,
  seedVisitor,
  TERMS_URL,
  type CaptureSeed,
  type FakeDeepCrm,
} from './website-chat-crm-fixture.js'

/**
 * The website chat's CRM capture (docs/plans/2026-10-16-website-chat/api.md →
 * Intake, step 3): a visitor who gave an email becomes a DeepCRM person as the
 * widget's CRM identity, once; a team with no CRM, a CRM identity who lost
 * their standing and a CRM that says no are recorded and never retried; a CRM
 * identity who lost their standing is also recorded on the widget, once, and
 * every later capture waits for a manager to take it over; the managers' alert
 * for it is read here and queued by nothing yet, because its first writer
 * ships a release after its readers; an outage is retried; and no line the job
 * writes carries the visitor's email or name.
 */

/** Every line any case logged: checked last for the visitor's email and name. */
const logged: Array<{ line: Record<string, unknown>; seed: CaptureSeed }> = []

type Standing = Awaited<ReturnType<typeof resolveLiveEntitlementDecision>>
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
}): WebsiteChatCrmCaptureDeps & { signer: ReturnType<typeof recordingSigner>; standingReads: unknown[] } => {
  const signer = input.signer ?? recordingSigner()
  const standingReads: unknown[] = []
  return {
    prisma: seed.prisma,
    deepCrm: { identity: signer.identity, mcpUrl: MCP_URL },
    secretResolver: { resolve: async () => null },
    callTool: input.deepCrm.callTool,
    resolveEntitlements: async (_client, principal) => {
      standingReads.push(principal)
      return standing(seed, input.standing ?? 'member')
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

/** What the widget records about its CRM identity, and any managers' alert queued for it. */
const crmIdentityHealth = async (seed: CaptureSeed) => {
  const widget = await seed.prisma.commsWebsiteChatWidget.findUniqueOrThrow({
    where: { endpointId: seed.endpointId },
    select: { crmIdentityProblem: true, crmIdentityProblemAt: true, crmIdentityHealthRevision: true },
  })
  const alerts = await seed.prisma.queueJob.findMany({
    where: {
      topic: COMMS_ATTENTION_ALERT_TOPIC,
      idempotencyKey: { startsWith: `clients-attention:website-chat-crm:${seed.endpointId}:` },
    },
    select: { idempotencyKey: true, payload: true },
  })
  return { ...widget, alerts }
}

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
    const deepCrm = fakeDeepCrm()
    const deps = depsFor(seed, { deepCrm })
    const outcome = await captureWebsiteChatVisitor(deps, payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'captured', recordId: 'rec-created', created: true, link: 'linked' })

    assert.deepEqual(deepCrm.calls.map((call) => call.tool),
      ['crm_schema_get', 'crm_records_query', 'crm_schema_get', 'crm_record_create', 'crm_activity_log', 'crm_note_add'])
    assert.deepEqual(deepCrm.callsTo('crm_records_query')[0], {
      object_type: 'person', filter: { attribute: 'emails', op: 'contains', value: seed.email }, limit: 10,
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
    // The words agreed to, quoted, so the note still says what they were after the team rewrites them.
    assert.equal(note.body, [
      `Accepted the terms at ${TERMS_URL} on ${CONSENT_AT.toISOString()} from ${FIRST_PAGE_URL}.`,
      `The sentence they agreed to: "${CONSENT_TEXT}"`,
    ].join('\n'))

    // Every call is the CRM identity's own, in the widget's UOA team; nobody else is ever signed as.
    assert.equal(deps.signer.calls.length, 6)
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
    assert.equal(deepCrm.calls.length, 6, 'a second delivery calls nothing')
    assert.equal(await seed.prisma.commsContactRecordLink.count({ where: { contactId: seed.contactId } }), 1)
  })
})

runDatabaseTest('an agreement recorded before its sentence was kept says when and where, and quotes nothing', async () => {
  await withSeed({ consent: 'without_sentence' }, async (seed) => {
    const deepCrm = fakeDeepCrm()
    await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    assert.equal(deepCrm.callsTo('crm_note_add')[0]!.body,
      `Accepted the terms at ${TERMS_URL} on ${CONSENT_AT.toISOString()} from ${FIRST_PAGE_URL}.`)
  })
})

runDatabaseTest('a person DeepCRM already holds under the email is reused, and a tenant without a source choice gets none', async () => {
  await withSeed({ name: null }, async (seed) => {
    const deepCrm = fakeDeepCrm({ existing: { id: 'rec-existing', email: seed.email, name: 'Zdeňka N.' } })
    const outcome = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'captured', recordId: 'rec-existing', created: false, link: 'linked' })
    assert.deepEqual(deepCrm.calls.map((call) => call.tool), ['crm_schema_get', 'crm_records_query', 'crm_activity_log'],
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
      assert.equal(line.recorded, true)

      // The widget says why and since when, under the transition's health revision. Its bell
      // alert is read by this build and queued from the next, so an older build never meets it.
      const health = await crmIdentityHealth(seed)
      assert.equal(health.crmIdentityProblem, 'identity_lost')
      assert.ok(health.crmIdentityProblemAt)
      assert.equal(health.crmIdentityHealthRevision, 1)
      assert.deepEqual(health.alerts, [], 'no alert is queued before every build reads its reason')

      // Until a manager takes the CRM identity over, a later capture asks nobody and records nothing again.
      const later = await captureWebsiteChatVisitor(deps, payloadOf(seed))
      assert.deepEqual(later, { outcome: 'skipped', reason: 'crm_identity_problem' })
      assert.equal(deps.standingReads.length, 1, 'their standing is not read again')
      assert.equal(deepCrm.calls.length, 0)
      assert.equal((await crmIdentityHealth(seed)).crmIdentityHealthRevision, 1)
    })
  }
})

runDatabaseTest('the managers who can take it over are told once, on the widget\'s page, and not after a take-over', async () => {
  // The reader ships a release before its writer: the job is the one the next release queues.
  await withSeed({}, async (seed) => {
    const manager = await seed.prisma.user.create({
      data: { email: `wc-crm-manager-${seed.endpointId}@example.test`, displayName: 'Mia Manager' },
    })
    // A manager grant without the organisation role the page and its take-over need: never told.
    const member = await seed.prisma.user.create({
      data: { email: `wc-crm-member-${seed.endpointId}@example.test`, displayName: 'Noor Member' },
    })
    try {
      await seed.prisma.organizationMember.createMany({ data: [
        { organizationId: seed.organizationId, userId: manager.id, role: 'admin' },
        { organizationId: seed.organizationId, userId: member.id, role: 'member' },
      ] })
      await seed.prisma.commsEndpointGrant.createMany({ data: [manager.id, member.id].map((userId) => ({
        endpointId: seed.endpointId, userId, role: 'manager' as const, grantedByUserId: seed.ownerId,
      })) })
      await captureWebsiteChatVisitor(depsFor(seed, { deepCrm: fakeDeepCrm(), standing: 'left' }), payloadOf(seed))
      const { crmIdentityHealthRevision: healthRevision } = await crmIdentityHealth(seed)
      const payload = CommsAttentionAlertJobPayloadSchema.parse({
        reason: 'crm_identity_lost', endpointId: seed.endpointId, healthRevision,
      })

      const written = await writeCommsAttentionAlerts(seed.prisma, payload)
      assert.deepEqual(written?.cause.recipientUserIds, [manager.id], 'the managers who can take it over, only')
      assert.equal(written?.cause.path, `/comms/accounts/${seed.endpointId}`)
      assert.equal(written?.written, 1)
      const [row] = await seed.prisma.userAlert.findMany({ where: { organizationId: seed.organizationId } })
      assert.equal(row?.kind, 'clients_attention')
      assert.equal(row?.eventKey, `clients-attention:website-chat-crm:${seed.endpointId}:1`)
      assert.equal(row?.commsEndpointId, seed.endpointId)
      assert.equal(row?.commsConversationId, null)
      assert.deepEqual(row?.metadata, { reason: 'crm_identity_lost' })
      assert.equal((await writeCommsAttentionAlerts(seed.prisma, payload))?.written, 0, 'a retried job rings nobody twice')
      // The lock screen hears that something stopped, never which website or whose name.
      assert.deepEqual(buildCommsAttentionPush(written!.cause), {
        title: "Website chat visitors aren't reaching your CRM",
        body: 'Open it to see what needs doing.',
        data: { url: `/comms/accounts/${seed.endpointId}` },
        collapseId: `clients-attention:endpoint:${seed.endpointId}`,
      })

      // A manager took it over before the job ran: there is nothing to tell.
      await seed.prisma.commsWebsiteChatWidget.update({
        where: { endpointId: seed.endpointId },
        data: { crmIdentityUserId: manager.id, crmIdentityProblem: null, crmIdentityProblemAt: null },
      })
      assert.equal(await writeCommsAttentionAlerts(seed.prisma, payload), null)
    } finally {
      const people = { in: [manager.id, member.id] }
      await seed.prisma.userAlert.deleteMany({ where: { userId: people } })
      await seed.prisma.commsEndpointGrant.deleteMany({ where: { userId: people } })
      await seed.prisma.organizationMember.deleteMany({ where: { userId: people } })
      await seed.prisma.user.deleteMany({ where: { id: people } })
    }
  })
})

runDatabaseTest('a refusal that is not about the CRM identity raises nothing on the widget', async () => {
  await withSeed({}, async (seed) => {
    const deepCrm = fakeDeepCrm({ refuse: { tool: 'crm_record_create', code: 'POLICY_DENIED' } })
    const outcome = await captureWebsiteChatVisitor(depsFor(seed, { deepCrm }), payloadOf(seed))
    assert.equal(outcome.outcome, 'refused')
    assert.equal(logged.at(-1)!.line.recorded, false)
    const health = await crmIdentityHealth(seed)
    assert.deepEqual([health.crmIdentityProblem, health.crmIdentityHealthRevision, health.alerts], [null, 0, []])
  })
  // An outage is retried by the queue and says nothing on the widget either.
  await withSeed({}, async (seed) => {
    await assert.rejects(captureWebsiteChatVisitor(
      depsFor(seed, { deepCrm: fakeDeepCrm(), standing: 'unavailable' }), payloadOf(seed),
    ))
    assert.equal((await crmIdentityHealth(seed)).crmIdentityProblem, null)
  })
})

runDatabaseTest('a refusal about a CRM identity the widget no longer names raises nothing', async () => {
  await withSeed({}, async (seed) => {
    // The widget stops naming the person (a take-over) between the capture reading it and recording its refusal.
    const deps = depsFor(seed, { deepCrm: fakeDeepCrm(), standing: 'left' })
    const takenOver: WebsiteChatCrmCaptureDeps = {
      ...deps,
      resolveEntitlements: async (...args: Parameters<typeof resolveLiveEntitlementDecision>) => {
        await seed.prisma.commsWebsiteChatWidget.update({
          where: { endpointId: seed.endpointId }, data: { crmIdentityUserId: null },
        })
        return deps.resolveEntitlements!(...args)
      },
    }
    const outcome = await captureWebsiteChatVisitor(takenOver, payloadOf(seed))
    assert.deepEqual(outcome, { outcome: 'refused', reason: 'identity_lost', code: null })
    const health = await crmIdentityHealth(seed)
    assert.deepEqual([health.crmIdentityProblem, health.alerts], [null, []], 'the refusal was about somebody else')
  })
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
    assert.equal((await crmIdentityHealth(seed)).crmIdentityProblem, 'identity_refused')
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
    assert.deepEqual(deepCrm.calls.map((call) => call.tool),
      ['crm_schema_get', 'crm_records_query', 'crm_schema_get', 'crm_record_create'])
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
