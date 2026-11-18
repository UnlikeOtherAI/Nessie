import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { nativeInterfaceApp } from '../src/lib/native-shell'
import { FAMILY_SIGN_IN_HEADLINES, signInBrandOf } from '../src/lib/sign-in-brand'

const organisation = { externalOrgId: 'org-1', iconUrl: null, name: 'Acme', slug: 'acme', theme: null }

test('the family address is Nessie Family\'s doorway', () => {
  assert.equal(signInBrandOf({ kind: null, interfaceApp: { basePath: '/app', interface: 'family' } }), 'family')
})

test('the Nessie Family app is the family doorway whatever origin its page shows', () => {
  const family = nativeInterfaceApp({ app: 'family' })
  assert.deepEqual(family, { interface: 'family', basePath: '/app' })
  assert.equal(signInBrandOf({ kind: null }, family), 'family')
  assert.equal(signInBrandOf(undefined, family), 'family')
  // The Nessie app, and an older shell that names no app, keep the work doorway.
  for (const info of [{ app: 'nessie' }, { app: 'work' }, { app: 'Family' }, { platform: 'ios' }, null]) {
    assert.equal(nativeInterfaceApp(info), null, JSON.stringify(info))
    assert.equal(signInBrandOf({ kind: null }, nativeInterfaceApp(info)), 'work')
  }
})

test('every other address is Nessie\'s', () => {
  assert.equal(signInBrandOf(undefined), 'work')
  assert.equal(signInBrandOf({ kind: null }), 'work')
  assert.equal(signInBrandOf({ kind: null, signInOrigin: 'https://nessie.works' }), 'work')
  assert.equal(signInBrandOf({ kind: 'organisation', organisation, signInOrigin: null }), 'work')
  assert.equal(signInBrandOf({ kind: 'team', organisation, signInOrigin: null }), 'work')
})

test('each family language has every welcome line the screen can pick', () => {
  const expected = Array.from({ length: FAMILY_SIGN_IN_HEADLINES }, (_, index) => String(index + 1).padStart(2, '0'))
  for (const locale of ['en-GB', 'cs']) {
    const catalog = JSON.parse(readFileSync(
      new URL(`../src/i18n/locales/${locale}/family-sign-in.json`, import.meta.url), 'utf8',
    )) as { brand: string; headlines: Record<string, string> }
    // A JSON object lists its whole-number keys ("10") before the rest ("01"), so compare them sorted.
    assert.deepEqual(Object.keys(catalog.headlines).sort(), expected, locale)
    assert.ok(Object.values(catalog.headlines).every((line) => line.trim().length > 0), locale)
    assert.equal(catalog.brand, 'Nessie Family')
  }
})
