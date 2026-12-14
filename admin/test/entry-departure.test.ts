import assert from 'node:assert/strict'
import test from 'node:test'
import { createEntryDeparture } from '../src/lib/entry-departure'
import { readTenantHandoff, tenantHandoffUrl, toBrowserEntryHandoffUrl } from '../src/lib/tenant-session-handoff'
import { createEntryStageStore } from '../src/lib/entry-stage-store'

const target = 'https://acme.nessie.works/design/channels?filter=mine#unread'

test('departure retry after proof expiry renews the exact destination with a live proof', async t => {
  let now = 1_000
  t.mock.method(Date, 'now', () => now)
  const proofs = new Map([['original', Date.now() + 60_000]])
  const navigations: string[] = []
  let mints = 0
  const departure = createEntryDeparture(tenantHandoffUrl(target, 'original'), {
    readScope: () => 'alice/session/team/slot',
    leave: href => { navigations.push(href) },
    prepare: async href => {
      assert.equal(href, target, 'path, query and original fragment survive renewal')
      mints += 1
      proofs.set('renewed', Date.now() + 60_000)
      return tenantHandoffUrl(href, 'renewed')
    },
  })
  const stage = createEntryStageStore()
  stage.depart(departure.leave, departure.retry)
  assert.equal(mints, 0, 'normal entry still uses the proof already issued by the exchange')
  now += 61_000
  assert.ok(proofs.get('original')! < Date.now())
  await stage.retry()
  const received = readTenantHandoff(navigations.at(-1))!
  assert.equal(received.proof, 'renewed')
  assert.ok(proofs.get(received.proof)! > Date.now(), 'destination receives a live proof')
  assert.equal(navigations.length, 2)
})

test('retirement, replacement and a second departure fence delayed renewal and old private holds', async () => {
  for (const retire of ['account', 'session', 'departure', 'back'] as const) {
    const stage = createEntryStageStore()
    const held = stage.hold({ identity: { name: 'Private team', imageUrl: 'private-image' } })
    const navigations: string[] = []
    let scope = 'alice/session/team/slot'
    let release!: (href: string) => void
    const proof = new Promise<string>(resolve => { release = resolve })
    const departure = createEntryDeparture(tenantHandoffUrl(target, 'original'), {
      readScope: () => scope, leave: href => { navigations.push(href) }, prepare: () => proof,
    })
    stage.depart(departure.leave, departure.retry)
    const retry = stage.retry()
    if (retire === 'account') {
      stage.retire()
      held.update({ identity: { name: 'Old private team', imageUrl: 'old-image' } })
      stage.hold({ identity: { name: 'Late hold', imageUrl: null } })
      stage.depart(() => { throw new Error('retired stage navigated') })
      assert.equal(stage.getSnapshot().identity, null)
      assert.equal(stage.getSnapshot().held, false)
    } else if (retire === 'session') scope = 'bob/session/other-team/slot'
    else if (retire === 'departure') stage.depart(() => undefined)
    else stage.arrive()
    release(tenantHandoffUrl(target, 'late-proof'))
    await retry
    assert.equal(navigations.length, 1, retire)
  }
})

test('a replaced session cannot even request a departure proof', async () => {
  let scope: string | null = 'alice/session/team/slot'
  let mints = 0
  const departure = createEntryDeparture(tenantHandoffUrl(target, 'original'), {
    readScope: () => scope, leave: () => { throw new Error('stale departure navigated') },
    prepare: async () => { mints += 1; return target },
  })
  scope = null
  await departure.retry(() => true)
  scope = 'alice/session/another-team/slot'
  await departure.retry(() => true)
  assert.equal(mints, 0)
})

test('openInBrowser renews the proof onto a browser-only entry path that restores the original route', async () => {
  const navigations: string[] = []
  const departure = createEntryDeparture(tenantHandoffUrl(target, 'original'), {
    readScope: () => 'alice/session/team/slot',
    leave: href => { navigations.push(href) },
    prepare: async href => {
      assert.equal(href, target)
      return tenantHandoffUrl(href, 'browser-proof')
    },
  })
  const stage = createEntryStageStore()
  stage.depart(departure.leave, departure.retry, departure.openInBrowser)
  stage.markRedirectedToApp()
  assert.equal(stage.getSnapshot().redirectedToApp, true)

  await stage.openInBrowser()
  const browserHref = navigations.at(-1)!
  assert.equal(new URL(browserHref).pathname, '/design/open-in-browser')
  assert.equal(new URL(browserHref).search, '')
  assert.deepEqual(readTenantHandoff(browserHref), {
    proof: 'browser-proof',
    cleanPath: '/design/channels?filter=mine#unread',
  })
})

test('toBrowserEntryHandoffUrl avoids Universal Link paths across work, app, and family hosts', () => {
  const appHref = toBrowserEntryHandoffUrl(tenantHandoffUrl('https://app.nessie.works/admin/billing?x=1', 'p1'))
  assert.equal(new URL(appHref).pathname, '/open-in-browser')
  assert.deepEqual(readTenantHandoff(appHref), { proof: 'p1', cleanPath: '/admin/billing?x=1' })

  const familyHref = toBrowserEntryHandoffUrl(tenantHandoffUrl('https://family.nessie.works/app/family/chat', 'p2'))
  assert.equal(new URL(familyHref).pathname, '/app/open-in-browser')
  assert.deepEqual(readTenantHandoff(familyHref), { proof: 'p2', cleanPath: '/app/family/chat' })

  const unsafe = 'https://acme.nessie.works/design/open-in-browser#nessie-handoff=p3&path=%2F%2Fevil.example%2Fphish'
  assert.deepEqual(readTenantHandoff(unsafe), { proof: 'p3', cleanPath: '/design/open-in-browser' })
})
