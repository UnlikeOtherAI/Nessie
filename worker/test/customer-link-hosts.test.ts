import assert from 'node:assert/strict'
import test from 'node:test'

import {
  UNREADABLE_LINK, hostWithinDomain, linkHostAllowed, linkHostsIn,
} from '../src/run/execute/customer-link-hosts.js'

/*
 * The link rule's host reader (docs/standards/clients-records.md → "Links"):
 * every URL-like piece is read with the URL parser, so the host it reports is
 * the host a click reaches, and a piece with no single host is unreadable,
 * which is never allowed.
 */

const OWN = { emailDomains: ['harbourbooks.cz'], websiteDomains: [] }

test('the URL parser decides the host, however the link is written', () => {
  for (const [text, host] of [
    ['https:///evil.net/collect', 'evil.net'],
    ['https:////evil.net', 'evil.net'],
    ['https:\\\\evil.net\\x', 'evil.net'],
    ['https:evil.net/path', 'evil.net'],
    ['see //evil.net/collect', 'evil.net'],
    ['https://harbourbooks.cz@evil.net/x', 'evil.net'],
    ['https://user:pass@EVIL.Net./', 'evil.net'],
    ['https://exämple.com/', 'xn--exmple-cua.com'],
    ['xn--exmple-cua.com/cart', 'xn--exmple-cua.com'],
    ['http://0x7f.1/', '127.0.0.1'],
    ['https:///203.0.113.10/collect', '203.0.113.10'],
    ['send it to 203.0.113.9 today', '203.0.113.9'],
    ['http://[2001:db8::1]:8080/', '[2001:db8::1]'],
    ['[2001:db8::1]', '[2001:db8::1]'],
    ['ｈｔｔｐｓ://ｅｘａｍｐｌｅ．ｃｏｍ', 'example.com'],
    ['evil。com', 'evil.com'],
    ['Visit HarbourBooks.CZ.', 'harbourbooks.cz'],
    ['Napište na info@HarbourBooks.cz', 'harbourbooks.cz'],
    ['javascript:alert(1)', 'javascript:'],
  ] as const) {
    assert.ok(linkHostsIn(text).includes(host), `${text} → ${linkHostsIn(text).join(', ')}`)
  }
})

test('a link with no single readable host is unreadable, and never allowed', () => {
  for (const text of ['https://', 'http://[::1', 'https:// /x']) {
    assert.deepEqual(linkHostsIn(text), [UNREADABLE_LINK], text)
  }
  assert.equal(linkHostAllowed(UNREADABLE_LINK, OWN), false)
})

test('ordinary sentences name no host', () => {
  for (const text of ['Time: 10:30, note: we open at 9.30', 'version 1.2.3', 'tel:+420 123 456 789',
    'Cena 1.500 Kč, doručení do 3.12.', 'r u open tmrw?? lol']) {
    assert.deepEqual(linkHostsIn(text), [], text)
  }
})

test('the team\'s own domains match label by label, in any case and with a trailing dot', () => {
  assert.equal(hostWithinDomain('www.harbourbooks.cz', 'HarbourBooks.cz.'), true)
  assert.equal(hostWithinDomain('evil-harbourbooks.cz', 'harbourbooks.cz'), false)
  assert.equal(hostWithinDomain('harbourbooks.cz.evil.com', 'harbourbooks.cz'), false)
  assert.equal(hostWithinDomain('xn--exmple-cua.com', 'exämple.com'), true)
  for (const text of ['https://HARBOURBOOKS.cz./kosik', 'https://shop.harbourbooks.cz', 'info@harbourbooks.cz']) {
    assert.ok(linkHostsIn(text).every((host) => linkHostAllowed(host, OWN)), text)
  }
})
