import assert from 'node:assert/strict'
import test from 'node:test'

import { WebsiteChatIntakeSchema, type WebsiteChatStartInput } from '@nessie/schemas'

import {
  decodeWebsiteChatCursor,
  encodeWebsiteChatCursor,
} from '../src/services/comms/website-chat-public/conversation.js'
import {
  parseWebsiteOrigin,
  websiteChatHostAllowed,
  websiteChatHostMatches,
} from '../src/services/comms/website-chat-public/origin.js'
import { visitorFactsFor } from '../src/services/comms/website-chat-public/start-input.js'

/**
 * Where a website chat may load and what its first message must carry
 * (docs/plans/2026-10-16-website-chat/api.md → "Public routes"), without a
 * server: a hostname is compared with Allowed websites label by label, never
 * as a suffix; the events cursor is the server's own and nothing else parses.
 */

test('an exact entry admits that hostname and nothing that merely ends like it', () => {
  assert.equal(websiteChatHostMatches('nessie.works', 'nessie.works'), true)
  assert.equal(websiteChatHostMatches('NESSIE.works', 'nessie.works'), true)
  for (const host of [
    'evil-nessie.works', 'xnessie.works', 'www.nessie.works', 'nessie.works.evil.com', 'nessie.work', 'works',
    'nessie.works.', '.nessie.works', 'nessie..works',
  ]) assert.equal(websiteChatHostMatches(host, 'nessie.works'), false, host)
})

test('a wildcard admits any name in front of its base, never the base or a lookalike', () => {
  for (const host of ['www.nessie.works', 'eu.shop.nessie.works', 'a-b.nessie.works']) {
    assert.equal(websiteChatHostMatches(host, '*.nessie.works'), true, host)
  }
  for (const host of ['nessie.works', 'evil-nessie.works', 'xnessie.works', 'nessie.works.evil.com', 'www.nessie.work']) {
    assert.equal(websiteChatHostMatches(host, '*.nessie.works'), false, host)
  }
  // A wildcard is only ever the first label of an entry.
  assert.equal(websiteChatHostMatches('www.nessie.works', 'www.*.works'), false)
  assert.equal(websiteChatHostMatches('www.nessie.works', '*'), false)
})

test('localhost is admitted only by its own entry, and only as itself', () => {
  assert.equal(websiteChatHostMatches('localhost', 'localhost'), true)
  for (const host of ['localhost.evil.com', 'app.localhost', 'evil-localhost']) {
    assert.equal(websiteChatHostMatches(host, 'localhost'), false, host)
  }
  assert.equal(websiteChatHostMatches('localhost', 'nessie.works'), false)
  assert.equal(websiteChatHostMatches('localhost', '*.localhost'), false)
})

test('a list admits a hostname any one entry admits, and an empty list admits none', () => {
  const list = ['nessie.works', '*.shop.nessie.works', 'localhost']
  assert.equal(websiteChatHostAllowed('nessie.works', list), true)
  assert.equal(websiteChatHostAllowed('eu.shop.nessie.works', list), true)
  assert.equal(websiteChatHostAllowed('shop.nessie.works', list), false)
  assert.equal(websiteChatHostAllowed('www.nessie.works', list), false)
  assert.equal(websiteChatHostAllowed('nessie.works', []), false)
})

test('only a website origin names a page: http or https, exactly scheme, host and port', () => {
  assert.deepEqual(parseWebsiteOrigin('https://www.nessie.works'), { origin: 'https://www.nessie.works', hostname: 'www.nessie.works' })
  assert.deepEqual(parseWebsiteOrigin('http://localhost:5173'), { origin: 'http://localhost:5173', hostname: 'localhost' })
  for (const header of [
    undefined, '', 'null', 'file://', 'chrome-extension://abc', 'https://www.nessie.works/', 'https://www.nessie.works/x',
    'https://user@www.nessie.works', 'not a url', 'ftp://www.nessie.works',
  ]) assert.equal(parseWebsiteOrigin(header), null, String(header))
})

test('the events cursor round-trips and nothing else is read as one', () => {
  const cursor = { eventId: 9_007_199_254_740_993n, handling: 'agent' as const, state: 'open' as const }
  assert.equal(encodeWebsiteChatCursor(cursor), '9007199254740993.agent.open')
  assert.deepEqual(decodeWebsiteChatCursor('9007199254740993.agent.open'), cursor)
  assert.deepEqual(decodeWebsiteChatCursor('0.waiting.resolved'), { eventId: 0n, handling: 'waiting', state: 'resolved' })
  for (const value of [
    '', '12', '12.agent', '-1.agent.open', '1.robot.open', '1.agent.closed', '1.agent.open.x', 'a.agent.open',
    '99999999999999999999.agent.open', '9223372036854775808.agent.open',
  ]) assert.equal(decodeWebsiteChatCursor(value), null, value)
})

const ORIGIN = 'https://www.nessie.works'
const first = (input: Partial<WebsiteChatStartInput> = {}): WebsiteChatStartInput => ({
  visitorId: 'visitor-0001', pageUrl: `${ORIGIN}/pricing`, language: 'de',
  message: 'Habt ihr samstags offen?', ...input,
})
const check = (
  input: Partial<WebsiteChatStartInput>,
  intake: Record<string, unknown>,
) => visitorFactsFor(first(input), { intake: WebsiteChatIntakeSchema.parse(intake), origin: ORIGIN })
const refusal = (input: Partial<WebsiteChatStartInput>, intake: Record<string, unknown>) => {
  const result = check(input, intake)
  return 'refused' in result ? result.refused : null
}

test('a first message carries what the page asks for, and nothing it does not', () => {
  assert.deepEqual(refusal({}, { name: 'required' }),
    { status: 400, code: 'INTAKE_FIELD_REQUIRED', field: 'name', message: 'A name is required' })
  assert.equal(refusal({ name: 'Jana' }, { name: 'off' })?.code, 'INTAKE_FIELD_NOT_ASKED')
  assert.equal(refusal({}, { email: 'required' })?.field, 'email')
  assert.equal(refusal({}, { consent: { required: true } })?.field, 'consentAcceptedAt')
  // An email is required only where the page requires one, and accepted whenever a visitor offers it:
  // the widget asks for one while nobody can answer, and that can change before the first message goes.
  assert.equal(refusal({}, { email: 'optional' }), null)
  assert.equal(refusal({ email: 'a@b.test' }, { email: 'off' }), null)

  const accepted = check(
    { name: 'Jana', email: '  Jana.Nova@Example.TEST ', consentAcceptedAt: '2026-10-16T10:00:00.000Z' },
    { name: 'required', email: 'required', consent: { required: true, url: `${ORIGIN}/terms` } },
  )
  assert.ok('facts' in accepted)
  assert.deepEqual(accepted.facts, {
    visitorId: 'visitor-0001', name: 'Jana', email: 'jana.nova@example.test',
    consent: { text: 'I agree to the terms and the privacy policy.', url: `${ORIGIN}/terms` },
    pageUrl: `${ORIGIN}/pricing`,
  })
  // Agreement the page never asked for is not recorded as given.
  const unasked = check({ consentAcceptedAt: '2026-10-16T10:00:00.000Z' }, {})
  assert.ok('facts' in unasked)
  assert.equal(unasked.facts.consent, undefined)
})

test('an agreement is recorded to the sentence the visitor was shown, never to one they were not', () => {
  const intake = { consent: { required: true, text: 'Ich stimme den AGB zu.', url: `${ORIGIN}/agb` } }
  const agreed = { consentAcceptedAt: '2026-10-19T09:00:00.000Z' }
  // The widget names the sentence beside the tick box; the live one is what is recorded.
  const shown = check({ ...agreed, consentText: 'Ich stimme den AGB zu.' }, intake)
  assert.ok('facts' in shown)
  assert.deepEqual(shown.facts.consent, { text: 'Ich stimme den AGB zu.', url: `${ORIGIN}/agb` })
  // The team rewrote it after the page loaded: refused, so the widget asks again with the new words.
  assert.deepEqual(refusal({ ...agreed, consentText: 'Ich stimme zu.' }, intake), {
    status: 409, code: 'CONSENT_CHANGED', field: 'consentText',
    message: 'The terms changed since this page loaded; ask the visitor to agree again',
  })
  // A widget that names no sentence (a loader cached from before it sent one) is recorded with the live one.
  const unnamed = check(agreed, intake)
  assert.ok('facts' in unnamed)
  assert.equal(unnamed.facts.consent?.text, 'Ich stimme den AGB zu.')
  // Without agreement asked for, a sentence changes nothing and records nothing.
  const unasked = check({ consentText: 'Ich stimme zu.' }, {})
  assert.ok('facts' in unasked)
  assert.equal(unasked.facts.consent, undefined)
})

test('the ids a widget chooses and the page it names are what a widget on this website sends', () => {
  for (const visitorId of ['visitor 0001', 'visitor/0001', 'návštěvník-01', '<script>1</script>']) {
    assert.equal(refusal({ visitorId }, {})?.field, 'visitorId', visitorId)
  }
  // The page is shown to the team: never a script address, and never another website's page.
  for (const pageUrl of [
    'javascript:alert(1)', 'data:text/html,hi', 'https://evil.test/pricing', 'http://www.nessie.works/pricing',
    'https://www.nessie.works.evil.test/', 'https://www.nessie.works:8443/',
  ]) assert.equal(refusal({ pageUrl }, {})?.field, 'pageUrl', pageUrl)
  // A page's query and fragment are not kept: they often carry a site's tokens or a person's details.
  const tagged = check({ pageUrl: `${ORIGIN}/account/orders?token=s3cret&email=jana%40example.test#top` }, {})
  assert.ok('facts' in tagged)
  assert.equal(tagged.facts.pageUrl, `${ORIGIN}/account/orders`)
})
