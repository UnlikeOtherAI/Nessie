import assert from 'node:assert/strict'
import test from 'node:test'

import { emailAddressPattern, httpUrlPattern } from '../text-identifiers.js'

/**
 * The two shapes the memory gate and the Agent Store's link check share. The
 * expressions are the ones `consolidation-filing.ts` held before they moved
 * here, so these cases pin that nothing about what they match changed.
 */

test('an e-mail address is found as running text writes one', () => {
  const text = 'Write to jana.novakova@acme.cz, or <ops+billing@acme.example> (not jana@localhost).'
  assert.deepEqual(text.match(emailAddressPattern()), ['jana.novakova@acme.cz,', 'ops+billing@acme.example'])
})

test('a link is found up to whitespace or a parenthesis, in either case', () => {
  const text = 'See [the doc](https://docs.acme.example/a?b=1) or HTTP://ACME.EXAMPLE now; ftp://x.example is not one.'
  assert.deepEqual(text.match(httpUrlPattern()), ['https://docs.acme.example/a?b=1', 'HTTP://ACME.EXAMPLE'])
})

test('each call is its own expression, so one caller cannot move another caller\'s lastIndex', () => {
  const first = emailAddressPattern()
  first.exec('a@b.cz and c@d.cz')
  assert.notEqual(first.lastIndex, 0)
  const second = emailAddressPattern()
  assert.notEqual(second, first)
  assert.equal(second.lastIndex, 0)
  assert.deepEqual(['a@b.cz', 'c@d.cz'], [...'a@b.cz c@d.cz'.matchAll(emailAddressPattern())].map((match) => match[0]))
})
