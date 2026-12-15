import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BROWSER_ACT_TOOL_ID, BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { NESSIE_RECRUIT_ACCESS_TOOLS } from '@nessie/schemas'
import { findNessieRecruit, recruitToolPolicy } from '@nessie/team-admin'

import { evaluateOriginGate, type OriginGateState } from '../src/run/browser-cloud/origin-gate.js'
import { authorizeToolCall } from '../src/run/tool-policy.js'

/**
 * What stands between Basil, with the browser granted, and an order nobody
 * approved (docs/standards/nessie-recruits.md → "Access"). Pinned here so a
 * change to any part is a deliberate one:
 *
 * - the browser is Basil's only by a person's grant, never by the hire;
 * - typing what a signed-in shop showed into another site asks a person;
 * - pressing the shop's own order button is not gated by the platform
 *   (docs/plans/2026-09-02-browserbase-cloud-browsers.md §7.1, and
 *   docs/standards/financial-guidance.md: "not a universal runtime payment
 *   gate"). What stops it is Basil's own instructions, which this test holds.
 */

const SHOP = 'https://groceries.example.co.uk'
const signedInAtShop = (): OriginGateState => ({
  authenticatedOrigins: new Set([SHOP]),
  currentUrl: `${SHOP}/basket`,
  touchedAuthenticated: true,
})

test('Basil holds the browser only once a person grants it', () => {
  const basil = findNessieRecruit('basil')
  assert.ok(basil)
  const enabled = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
  const hired = recruitToolPolicy(basil) ?? {}
  assert.equal(authorizeToolCall(BROWSER_ACT_TOOL_ID, enabled, BUILTIN_TOOL_DEFINITIONS, hired, null, 'shared')
    .allowed, false, 'the hire alone gives no browser')
  const granted = { ...hired, ...Object.fromEntries(NESSIE_RECRUIT_ACCESS_TOOLS.browser.map((id) => [id, true])) }
  assert.deepEqual(authorizeToolCall(BROWSER_ACT_TOOL_ID, enabled, BUILTIN_TOOL_DEFINITIONS, granted, null, 'shared'),
    { allowed: true }, 'the one browser grant reaches every verb')
})

test('a signed-in shop: carrying its page to another site asks a person, its own buttons do not', () => {
  const elsewhere = evaluateOriginGate(signedInAtShop(), 'https://forms.example.org/', {
    action: 'type', nodeId: 4, text: 'card ending 4242',
  })
  assert.equal(elsewhere.allowed, false, 'a write on a site the browser is not signed in to waits for a person')
  const placeOrder = evaluateOriginGate(signedInAtShop(), `${SHOP}/checkout`, { action: 'click', nodeId: 9 })
  assert.equal(placeOrder.allowed, true,
    'the shop’s own order button is not gated: the platform asks nothing on a same-origin click')
})

test('what stops an unapproved order is Basil’s own rule, kept in its instructions', () => {
  const rule = (findNessieRecruit('basil')?.instructions ?? '').replace(/\s+/gu, ' ')
  assert.ok(rule.includes('You place an order only after a parent has seen that exact basket, its total and its '
    + 'delivery time, and said yes.'), 'the rule a parent relies on is in every run’s instructions')
  assert.ok(rule.includes('If it is not in front of you, keep to the rules here, plan and list as asked, do not '
    + 'order anything'), 'without its method it orders nothing')
})
