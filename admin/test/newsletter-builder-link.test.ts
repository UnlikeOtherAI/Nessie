import assert from 'node:assert/strict'
import test from 'node:test'

import { toLinkAddress } from '../src/components/features/comms/newsletter/builder/link-address'

test('a whole web, mail or phone address is kept as typed', () => {
  assert.equal(toLinkAddress('https://acme.com/menu?a=1'), 'https://acme.com/menu?a=1')
  assert.equal(toLinkAddress('  http://acme.com  '), 'http://acme.com')
  assert.equal(toLinkAddress('mailto:hello@acme.com'), 'mailto:hello@acme.com')
  assert.equal(toLinkAddress('tel:+420123456789'), 'tel:+420123456789')
})

test('an address a person did not finish is completed', () => {
  assert.equal(toLinkAddress('acme.com'), 'https://acme.com')
  assert.equal(toLinkAddress('www.acme.com/menu'), 'https://www.acme.com/menu')
  assert.equal(toLinkAddress('hello@acme.com'), 'mailto:hello@acme.com')
})

test('anything else is not a link', () => {
  assert.equal(toLinkAddress(''), null)
  assert.equal(toLinkAddress('   '), null)
  assert.equal(toLinkAddress('our menu'), null)
  assert.equal(toLinkAddress('menu'), null)
  assert.equal(toLinkAddress('javascript:alert(1)'), null)
  assert.equal(toLinkAddress('data:text/html,<b>x</b>'), null)
  assert.equal(toLinkAddress('ftp://files.acme.com'), null)
  assert.equal(toLinkAddress('https://acme.com/a b'), null)
})
