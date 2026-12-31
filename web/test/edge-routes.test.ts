import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { LOCALES } from '../src/i18n/locales'
import { localizePath } from '../src/i18n/paths'
import { movedPages } from '../src/pages/moved-pages'
import { pages } from '../src/pages/registry'

// nessie.works serves the prerendered website and hands a fixed set of
// addresses to the admin app. A website page whose address matches one of
// those rules is never served: the visitor gets the admin's empty shell and
// search engines record it as a soft 404, as happened to /contact.

const conf = readFileSync(join(import.meta.dirname, '..', '..', 'infrastructure', 'docker', 'web-nginx.conf'), 'utf8')
const mainServer = conf.slice(0, conf.indexOf('server_name family.nessie.works'))

/** The regex locations of the nessie.works server that proxy to the admin. */
const adminRules = [...mainServer.matchAll(/location ~\*? ("?)(.+?)\1 \{\s*proxy_pass \$nessie_admin;/g)]
  .map(([, , pattern = '']) => new RegExp(pattern))

test('the edge sends hosted contact forms to the admin', () => {
  assert.ok(adminRules.length > 0)
  assert.ok(adminRules.some((rule) => rule.test('/contact/5cda4bce-1443-4dde-8f93-a19daeaeb780')))
  assert.ok(adminRules.some((rule) => rule.test('/login')))
})

test('no website page, in any language, is claimed by an admin rule', () => {
  const addresses = LOCALES.flatMap(({ code }) => ['/', ...pages.map((page) => page.path)]
    .map((path) => localizePath(path, code)))
  const claimed = addresses.filter((address) => adminRules.some((rule) => rule.test(address)))
  assert.deepEqual(claimed, [])
})

test('an old address forwards to a page that exists and takes no page’s place', () => {
  for (const { code } of LOCALES) {
    const addresses = new Set(pages.map((page) => localizePath(page.path, code)))
    for (const { from, to } of movedPages) {
      assert.ok(addresses.has(localizePath(to, code)), `${code} ${to}`)
      assert.ok(!addresses.has(localizePath(from, code)), `${code} ${from}`)
    }
  }
})

test('the page policy lets the signup form draw Cloudflare Turnstile, in both places it is set', () => {
  const policies = [...mainServer.matchAll(/Content-Security-Policy "([^"]+)"/g)].map(([, policy = '']) => policy)
  assert.equal(policies.length, 2)
  for (const policy of policies) {
    for (const directive of ['script-src', 'connect-src', 'frame-src']) {
      const sources = policy.split('; ').find((part) => part.startsWith(`${directive} `)) ?? ''
      assert.ok(sources.split(' ').includes('https://challenges.cloudflare.com'), `${directive} names Turnstile`)
    }
    const connect = (policy.split('; ').find((part) => part.startsWith('connect-src ')) ?? '').split(' ')
    assert.deepEqual(connect.filter((source) => source.includes('mixpanel.com')), [
      'https://api-eu.mixpanel.com/track',
      'https://api.mixpanel.com/track',
    ])
  }
})
