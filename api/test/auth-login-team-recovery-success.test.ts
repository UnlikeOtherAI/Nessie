import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  ALICE,
  ORG,
  TEAM,
  aliceBearer,
  assertNoEmailIdentityTraffic,
  assertUntouched,
  buildApp,
  recoveryExchange,
  stubAliceExchange,
  type MutationSpy,
} from './auth-login-team-target-fixture.js'

/**
 * Success-and-discriminant coverage for the account-bound team-switch
 * recovery login: after the bearer and the exchanged UOA identity match on
 * the immutable subject, the renewed session is issued for the bearer's EXACT
 * local user — never a user resolved by the (possibly changed) email — and
 * every refusal still runs before the billing confirm. The email-remap
 * mismatch expectation is deliberately gone: identity is the UOA subject.
 */

const EXPECTED = { organizationId: ORG, teamId: TEAM }

test('Alice reauthorizing as Bob on the SAME target is an identity mismatch', async () => {
  const upstream = stubAliceExchange({ email: 'bob@example.com', subject: 'uoa-subject-bob' })
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)

  const response = await recoveryExchange(app, {
    bearer: (await aliceBearer()),
    expectedTeam: EXPECTED,
  })

  assert.equal(response.json().error.code, 'TEAM_IDENTITY_MISMATCH')
  assertUntouched(response, spy, upstream)
})

test('a wrong organization target is refused BEFORE the billing confirm', async () => {
  const upstream = stubAliceExchange()
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)

  const response = await recoveryExchange(app, {
    bearer: (await aliceBearer()),
    expectedTeam: { organizationId: 'uoa-org-b', teamId: TEAM },
  })

  assert.equal(response.json().error.code, 'TEAM_TARGET_MISMATCH')
  assertUntouched(response, spy, upstream)
})

test('a wrong team within the same organization is refused BEFORE the billing confirm', async () => {
  const upstream = stubAliceExchange()
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)

  const response = await recoveryExchange(app, {
    bearer: (await aliceBearer()),
    expectedTeam: { organizationId: ORG, teamId: 'uoa-team-b' },
  })

  assert.equal(response.json().error.code, 'TEAM_TARGET_MISMATCH')
  assertUntouched(response, spy, upstream)
})

test('same subject and target with a REGRESSED epoch is refused BEFORE any effect', async () => {
  // The bearer proves epoch 3 while UOA returns epoch 2: the returned session
  // is stale proof, refused as an identity mismatch even though the subject,
  // organization, and team all match exactly.
  const upstream = stubAliceExchange({ tv: 2 })
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy)

  const response = await recoveryExchange(app, {
    bearer: (await aliceBearer()),
    expectedTeam: EXPECTED,
  })

  assert.equal(response.statusCode, 401, response.body)
  assert.equal(response.json().error.code, 'TEAM_IDENTITY_MISMATCH')
  assertUntouched(response, spy, upstream)
})

test('a cross-org reauthorization lands in the freshly materialized TARGET org', async () => {
  // Alice's bearer is scoped to org A; UOA returns a valid session for org B
  // (a team she is entitled to but has never entered locally). Under the
  // per-UOA-org model that is a legitimate switch: the recovery materializes
  // org B, creates ITS `nessie` account link (there is no older state to fence
  // against — same as first login), and issues the session scoped there.
  const upstream = stubAliceExchange({
    activeOrgId: 'uoa-org-b',
    activeTeamId: 'uoa-team-b',
    tv: 4,
  })
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const organizationId = randomUUID()
  const app = await buildApp(spy, {
    organizationId,
    // The SOURCE org's link backs the pre-billing proof of Alice's credential.
    productAccountLinkRows: [{
      activeOrgId: ORG,
      activeTeamId: TEAM,
      organizationId,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: 'uoa-subject-alice',
      uoaTokenVersion: 3,
      userId: ALICE.id,
    }],
  })

  const response = await recoveryExchange(app, {
    bearer: (await aliceBearer({ org: organizationId })),
    expectedTeam: { organizationId: 'uoa-org-b', teamId: 'uoa-team-b' },
  })

  assert.equal(response.statusCode, 200, response.body)
  assert.equal(spy.cookieIssued, true)
  assert.equal(upstream.billingConfirms, 1)
  assert.equal(upstream.orgMeReads, 4)
  assert.deepEqual(upstream.readModes, ['directory', 'subject', 'subject', 'subject', 'subject'])
  assert.equal(upstream.directoryReads, 1)
  assert.equal(response.json().data.me.user.id, ALICE.id)
  // The target Organization was materialized and its link CREATED (the claim's
  // first-entry branch), rather than the source link being reused cross-org.
  assert.equal(spy.calls.includes('organization.create'), true)
  assert.equal(spy.calls.includes('productAccountLink.create'), true)
  // The other first-party links follow the committed recovery, so agents in
  // the new organisation can reach Ledger at once.
  assert.equal(spy.calls.indexOf('productAccountLink.sync') > spy.calls.indexOf('productAccountLink.create'), true)
  assertNoEmailIdentityTraffic(spy)
})

test('same subject with a newer epoch and an email colliding with another local user succeeds', async () => {
  // The exchanged email belongs to a DIFFERENT local user: an email lookup
  // would resolve (and hijack) that principal. The subject match is the
  // identity, so the session must come back for Alice's exact local UUID.
  const upstream = stubAliceExchange({ email: 'alice-alias@example.com', tv: 4 })
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const app = await buildApp(spy, {
    organizationId,
    // The exact, linked Nessie account link the recovery fence claims: this
    // org, Alice, the nessie product, linked, bearer epoch 3 <= returned 4.
    productAccountLinkRows: [{
      activeOrgId: ORG,
      activeTeamId: TEAM,
      organizationId,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: 'uoa-subject-alice',
      uoaTokenVersion: 3,
      userId: ALICE.id,
    }],
    projectRows: [{ id: projectId, organizationId }],
    teamRows: [
      {
        id: randomUUID(),
        externalOrgId: ORG,
        externalTeamId: TEAM,
        projectId,
      },
    ],
    users: [
      ALICE,
      { email: 'alice-alias@example.com', id: randomUUID(), tokenVersion: 1 },
    ],
  })

  const response = await recoveryExchange(app, {
    // The bearer's local organization claim IS the recovery's org scope: it
    // must be the seeded organization holding the exact link.
    bearer: (await aliceBearer({ org: organizationId })),
    expectedTeam: EXPECTED,
  })

  assert.equal(response.statusCode, 200, response.body)
  assert.equal(spy.cookieIssued, true)
  assert.equal(upstream.billingConfirms, 1)
  assert.equal(upstream.orgMeReads, 4)
  assert.deepEqual(upstream.readModes, ['directory', 'subject', 'subject', 'subject', 'subject'])
  assert.equal(upstream.directoryReads, 1)
  const payload = response.json().data
  assert.equal(payload.token.length > 0, true)
  assert.equal(payload.me.user.id, ALICE.id)
  assertNoEmailIdentityTraffic(spy)
})

test('ordinary UOA login saves the pre-login language before returning the session', async () => {
  const upstream = stubAliceExchange()
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy, {
    users: [{ ...ALICE, uoaSub: 'uoa-subject-alice' }],
  })

  const response = await recoveryExchange(app, { locale: 'cs' })

  assert.equal(response.statusCode, 200, JSON.stringify(response.json()))
  assert.equal(upstream.orgMeReads, 4)
  assert.deepEqual(upstream.readModes, ['directory', 'subject', 'subject', 'subject', 'subject'])
  assert.equal(upstream.directoryReads, 1)
  assert.deepEqual(upstream.localeWrites, ['cs'])
  assert.equal(response.json().data.me.user.preferences.language, 'cs')
  assert.equal(response.json().data.localeWriteFailed, undefined)
})

test('a failed UOA locale write keeps login usable and reports the retry signal', async () => {
  const upstream = stubAliceExchange()
  upstream.localeWriteStatus = 503
  const spy: MutationSpy = { calls: [], cookieIssued: false }
  const app = await buildApp(spy, {
    users: [{ ...ALICE, uoaSub: 'uoa-subject-alice' }],
  })

  const response = await recoveryExchange(app, { locale: 'fr' })

  assert.equal(response.statusCode, 200, JSON.stringify(response.json()))
  assert.equal(upstream.orgMeReads, 4)
  assert.deepEqual(upstream.readModes, ['directory', 'subject', 'subject', 'subject', 'subject'])
  assert.equal(upstream.directoryReads, 1)
  assert.deepEqual(upstream.localeWrites, ['fr'])
  assert.equal(response.json().data.localeWriteFailed, true)
})
