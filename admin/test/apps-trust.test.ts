import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appTrustBadge,
  appTrustOrigin,
  appTrustState,
  builtInAppText,
  showsTrustBadgeOnCard,
  type AppTrustState,
} from '../src/components/features/apps/app-trust.js'
import type { PillTone } from '../src/components/primitives/Pill.js'

/**
 * How far Nessie vouches for an app, said in one chip with one of four words.
 * The chip must read the same on the card and in the detail hero, so clicking
 * through never changes the story about who checked the thing.
 */

const STATES: readonly AppTrustState[] = ['reviewed', 'made', 'notReviewed', 'blocked']

const PILL_TONES: readonly PillTone[] = ['accent', 'danger', 'info', 'muted', 'outline', 'success', 'warning']

type Facts = Parameters<typeof appTrustState>[0]
const facts = (overrides: Partial<Facts> = {}): Facts => ({
  appSource: 'mcp_registry', classification: undefined, madeByNessie: false,
  nessieApproved: false, trustLevel: 'community', ...overrides,
})

test('the four words, each with the sentence that says what it means', () => {
  assert.deepEqual(appTrustBadge('notReviewed'), {
    state: 'notReviewed',
    iconId: 'unknown',
    label: 'Not reviewed',
    description: 'Nessie hasn’t checked this app. Connect it only if you trust who made it.',
    tone: 'muted',
  })
  assert.equal(appTrustBadge('reviewed').label, 'Reviewed by Nessie')
  assert.equal(appTrustBadge('made').label, 'Made by Nessie')
  assert.equal(appTrustBadge('blocked').label, 'Blocked')
})

test('every state is distinguishable and every tone is a shared Pill tone', () => {
  const badges = STATES.map((state) => appTrustBadge(state))
  assert.equal(new Set(badges.map((badge) => badge.label)).size, STATES.length)
  assert.equal(new Set(badges.map((badge) => badge.iconId)).size, STATES.length)
  for (const badge of badges) {
    assert.ok(badge.description.endsWith('.'), badge.state)
    assert.ok(PILL_TONES.includes(badge.tone), `${badge.state}: ${badge.tone}`)
  }
})

test('a built-in connector says it is built into Nessie, never that Nessie made the service', () => {
  assert.equal(appTrustOrigin({ distribution: 'builtin' }), 'builtIn')
  for (const distribution of ['remote', 'package'] as const) {
    assert.equal(appTrustOrigin({ distribution }), 'catalogue', distribution)
  }
  const builtIn = appTrustBadge('made', 'builtIn')
  assert.deepEqual(builtIn, {
    state: 'made',
    iconId: 'shield',
    label: 'Built into Nessie',
    description: 'Nessie connects this with its own connector, so no third-party app is involved.',
    tone: 'accent',
  })
  // The card's cube badge reads the same words as the chip.
  assert.deepEqual(builtInAppText(), { label: builtIn.label, description: builtIn.description })
  // A catalogue app Nessie made still says so; other states keep their own words.
  assert.equal(appTrustBadge('made', 'catalogue').label, 'Made by Nessie')
  assert.equal(appTrustBadge('blocked', 'builtIn').label, 'Blocked')
  assert.equal(appTrustBadge('reviewed', 'builtIn').label, 'Reviewed by Nessie')
})

test('blocked wins, then a current review, then Nessie authorship', () => {
  assert.equal(appTrustState(facts({ trustLevel: 'blocked', nessieApproved: true })), 'blocked')
  assert.equal(appTrustState(facts({ nessieApproved: true, madeByNessie: true })), 'reviewed')
  assert.equal(appTrustState(facts({ classification: 'checked' })), 'reviewed')
  assert.equal(appTrustState(facts({ classification: 'nessie_approved' })), 'reviewed')
  assert.equal(appTrustState(facts({ madeByNessie: true })), 'made')
  assert.equal(appTrustState(facts({ classification: 'nessie_made' })), 'made')
  assert.equal(appTrustState(facts({ trustLevel: 'nessie' })), 'made')
})

test('what Nessie has not checked is one word, whoever published it', () => {
  for (const trustLevel of ['verified', 'community', 'unknown'] as const) {
    assert.equal(appTrustState(facts({ trustLevel })), 'notReviewed', trustLevel)
  }
  assert.equal(appTrustState(facts({ classification: 'public_unverified' })), 'notReviewed')
  // A curator's classification replaces the legacy level it was written over.
  assert.equal(appTrustState(facts({ trustLevel: 'nessie', classification: 'public_unverified' })), 'notReviewed')
})

test('Nessie\'s manifest decides its rows: a vendor connector it reviewed, everything else made by Nessie', () => {
  assert.equal(appTrustState(facts({ nessieApp: 'connector', trustLevel: 'verified' })), 'reviewed')
  for (const nessieApp of ['api', 'builtin', 'first_party', 'product'] as const) {
    assert.equal(appTrustState(facts({ nessieApp, trustLevel: 'nessie' })), 'made', nessieApp)
  }
  // A curator's classification does not override the manifest, and blocked still wins.
  assert.equal(appTrustState(facts({ nessieApp: 'connector', classification: 'public_unverified' })), 'reviewed')
  assert.equal(appTrustState(facts({ nessieApp: 'connector', trustLevel: 'blocked' })), 'blocked')
  // The review checked the vendor's listing and sign-in, not a live account, and the chip says so.
  assert.equal(appTrustOrigin({ distribution: 'remote', nessieApp: 'connector' }), 'nessieConnector')
  assert.equal(appTrustOrigin({ distribution: 'builtin', nessieApp: 'builtin' }), 'builtIn')
  assert.equal(appTrustOrigin({ distribution: 'remote', nessieApp: 'api' }), 'catalogue')
  const listed = appTrustBadge('reviewed', 'nessieConnector')
  assert.equal(listed.label, 'Reviewed by Nessie')
  assert.equal(listed.description,
    'Nessie checked that the vendor publishes this connector and how you sign in. Nessie hasn’t tried it with a real account.')
  assert.equal(appTrustBadge('reviewed', 'catalogue').description, 'Nessie checked this version of the app.')
})

test('a Nessie catalogue app is judged by its own approval and authorship flags', () => {
  const catalogue = facts({ appSource: 'nessie_catalog', classification: 'checked' })
  assert.equal(appTrustState(catalogue), 'notReviewed')
  assert.equal(appTrustState({ ...catalogue, nessieApproved: true }), 'reviewed')
})

test('only Not reviewed is withheld from the card — printing it on every registry app is noise', () => {
  assert.equal(showsTrustBadgeOnCard('notReviewed'), false)
  for (const state of STATES.filter((entry) => entry !== 'notReviewed')) {
    assert.equal(showsTrustBadgeOnCard(state), true, state)
  }
})
