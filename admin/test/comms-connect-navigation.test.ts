import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

import { routeBackLabelKey } from '../src/navigation/route-back-labels'
import { NAV_ITEMS } from '../src/navigation/nav-items'
import { surfaceSeedChain } from '../src/navigation/surface-lookup'
import { SURFACES, matchSurface } from '../src/navigation/surfaces'
import { resolveBack } from '../src/navigation/back'
import { createPhoneHistoryLedger } from '../src/navigation/phone-navigation-ledger'

test('the connect flow is its own screen, not a channel whose id is "connect"', () => {
  const connect = matchSurface('/comms/accounts/connect')?.surface
  assert.equal(connect?.type, 'flow')
  assert.equal(connect?.section, 'admin')
  assert.equal(connect?.depth, 2)
  assert.deepEqual(connect?.intent?.state, ['session'])
  assert.deepEqual(connect?.parentOf?.([] as unknown as RegExpMatchArray), {
    label: 'Back to Channels', pathname: '/comms/accounts',
  })
  const channel = matchSurface('/comms/accounts/11111111-1111-4111-8111-111111111111')?.surface
  assert.equal(channel?.type, 'detail')
  assert.notEqual(channel, connect)
})

test('every Clients screen’s Back label has a translation', () => {
  const clients = SURFACES.filter((surface) => surface.section === 'comms' && surface.parentOf)
  assert.ok(clients.length > 5)
  for (const surface of clients) {
    const match = ['/comms/x/y/z', 'x', 'y', 'z'] as unknown as RegExpMatchArray
    const parent = surface.parentOf?.(match)
    if (!parent) continue
    assert.ok(routeBackLabelKey(parent.label), `missing route-parent translation for ${parent.label}`)
  }
})


test('client settings belong to Admin on reload, while client work stays in Clients', () => {
  for (const path of ['/comms/accounts', '/comms/accounts/a1', '/comms/accounts/connect',
    '/comms/saved-replies', '/comms/crm-settings']) {
    assert.equal(matchSurface(path)?.surface.section, 'admin', path)
    assert.equal(matchSurface(path)?.surface.root, '/admin', path)
    assert.ok(surfaceSeedChain(path).includes('/admin'), path)
    assert.deepEqual(NAV_ITEMS.filter((item) => item.isActive(path)).map((item) => item.id), ['admin'], path)
  }
  for (const path of ['/comms/businesses', '/comms/locations', '/comms/customers']) {
    assert.equal(matchSurface(path)?.surface.section, 'comms', path)
  }
})

test('Clients parent labels resolve in every supported locale', () => {
  const labels = ['Back to Agent Activity', 'Back to Account', 'Back to Tasks']
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'es', 'fr', 'it']) {
    const shell = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/shell.json`, import.meta.url), 'utf8'))
    for (const label of labels) {
      const key = routeBackLabelKey(label)
      assert.ok(key, label)
      const value = shell.navigation.parents[key.slice('navigation.parents.'.length)]
      assert.equal(typeof value, 'string', `${locale}: ${key}`)
      assert.ok(value.trim().length > 0 && value !== key, `${locale}: untranslated ${key}`)
    }
  }
})


test('Clients work and replies return through their owning Activity history', () => {
  const home = '/comms/accounts/account/activity'
  const thread = `${home}/threads/thread`
  const reply = `${thread}/replies/message`
  for (const [path, parent] of [[thread, home], [reply, thread]]) {
    const match = matchSurface(path)
    assert.ok(match)
    assert.equal(match.surface.section, 'comms')
    assert.equal(match.surface.parentOf?.(match.match)?.pathname, parent)
  }
  assert.notEqual(matchSurface(home)?.surface.identityOf?.([home, 'account'] as RegExpMatchArray),
    matchSurface(thread)?.surface.identityOf?.([thread, 'account', 'thread'] as RegExpMatchArray))
})

test('a reloaded Clients work link restores its history page through shared Back', () => {
  const home = '/comms/accounts/account/activity'
  const thread = `${home}/threads/thread`
  const page = '?cursor=older&page=2&direction=backward&limit=50&scope=account'
  const ledger = createPhoneHistoryLedger('reload', `${thread}${page}&unrelated=discard`)
  const back = resolveBack({ pathname: thread, owners: null, ledger })
  assert.equal(back?.kind, 'route')
  assert.ok(back?.kind === 'route')
  assert.equal(back.mode, 'replace', 'reload never invents a browser history entry')
  const restored = new URL(back.to, 'https://nessie.local')
  assert.equal(restored.pathname, home)
  assert.deepEqual([...restored.searchParams].sort(), [...new URLSearchParams(page)].sort())
  assert.equal(restored.searchParams.has('unrelated'), false, 'only declared parent state follows Back')
})
