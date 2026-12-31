import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { answer, faults, room, settled } from './core-fixtures'
import { approvalTeam, classifyLink, type LinkConfig, type TeamIds } from './links/classify'
import { LinkRouter, type LinkHost } from './links/router'

const CONFIG: LinkConfig = {
  app: 'nessie', adminUrl: 'https://app.nessie.works', authCallbackUrl: 'nessie://auth/callback',
  consentCallbackUrl: 'nessie://consent/callback',
}
const HERE: TeamIds = { organizationId: 'org-1', teamId: 'team-1' }
const THERE: TeamIds = { organizationId: 'org-2', teamId: 'team-2' }
const approval = ({ organizationId, teamId }: TeamIds): string =>
  `/settings/security?authorize=a&approvalOrg=${organizationId}&approvalTeam=${teamId}`

test('a link to this app opens in the app, and only a link to somewhere else leaves it', () => {
  const kinds: [string, ReturnType<typeof classifyLink>][] = [
    [`https://app.nessie.works${room(1)}?message=m`, { kind: 'open', address: `${room(1)}?message=m` }],
    // The app says itself that it cannot open this one.
    ['https://app.nessie.works/unknown/place', { kind: 'open', address: '/unknown/place' }],
    ['https://acme.nessie.works/sales/projects/p1',
      { kind: 'team', host: 'acme.nessie.works', team: 'sales', address: '/projects/p1' }],
    ['nessie://auth/callback?code=c', { kind: 'sign-in', callbackUrl: 'nessie://auth/callback?code=c' }],
    ['nessie://consent/callback?state=s', { kind: 'consent', callbackUrl: 'nessie://consent/callback?state=s' }],
    // A tapped live progress, as iOS and as Android write its address.
    ['nessie://live-progress?path=/channels/c1/threads/t1', { kind: 'open', address: '/channels/c1/threads/t1' }],
    ['nessie://home-widget?path=%2Fcalendar', { kind: 'open', address: '/calendar' }],
    ['nessie://home-widget?path=%2Fcalendar&team=team-2', { kind: 'own-team', teamId: 'team-2', address: '/calendar' }],
    ['nessie://live-progress?path=%2Fchannels%2Fc1%3Fmessage%3Dm',
      { kind: 'open', address: '/channels/c1?message=m' }],
    ['https://example.com/page', { kind: 'outside', url: 'https://example.com/page' }],
  ]
  for (const [url, link] of kinds) assert.deepEqual(classifyLink(url, CONFIG), link, url)
  for (const url of ['nessie://other', 'nessie://live-progress?path=https://example.com/',
    'nessie://home-widget?team=team-2&path=https://example.com/', 'other://live-progress?path=/channels',
    'javascript:alert(1)', 'https://ada:pw@example.com/', 'https://a.example\\b',
    'https://example.com/\u0000', 'file:///etc/hosts', '', `https://example.com/${'a'.repeat(4096)}`]) {
    assert.deepEqual(classifyLink(url, CONFIG), { kind: 'refused' }, url)
  }
})

test('every section the system hands to the app is one it opens, on iOS and Android alike', () => {
  const sections: string[] = createRequire(import.meta.url)('../../variants/hosted-links').workSections
  const associated = (file: string, prefix: string, app: string): string[] => {
    const site = JSON.parse(readFileSync(
      fileURLToPath(new URL(`../../../infrastructure/docker/native-links/${file}`, import.meta.url).toString()),
      'utf8'))
    const details: { appIDs: string[]; components: { '/': string }[] }[] = site.applinks.details
    const paths = details.filter(detail => detail.appIDs.includes(app))
      .flatMap(detail => detail.components.map(component => component['/']))
    const named = paths.filter(path => !path.endsWith('/*')).map(path => path.slice(prefix.length))
    assert.deepEqual(paths, named.flatMap(name => [`${prefix}${name}`, `${prefix}${name}/*`]), file)
    return named
  }
  const phone = '23B7GTLBN7.com.unlikeotherai.nessie'
  for (const [file, prefix] of [['app-aasa.json', '/'], ['root-aasa.json', '/*/']] as const) {
    assert.deepEqual(associated(file, prefix, phone), sections, file)
    // The Mac app gives a browser a window of its own; its main window is no place for that page.
    assert.deepEqual(associated(file, prefix, `${phone}.desktop`),
      sections.filter(section => section !== 'browser-window'), file)
  }
  for (const section of sections) {
    assert.deepEqual(classifyLink(`https://app.nessie.works/${section}`, CONFIG),
      { kind: 'open', address: `/${section}` })
    assert.deepEqual(classifyLink(`https://acme.nessie.works/sales/${section}`, CONFIG),
      { kind: 'team', host: 'acme.nessie.works', team: 'sales', address: `/${section}` })
  }
})

test('the family app opens its own folder and leaves the site around it to the browser', () => {
  const family: LinkConfig = { ...CONFIG, app: 'family', adminUrl: 'https://family.nessie.works/app' }
  assert.deepEqual(classifyLink('https://family.nessie.works/app/family/lists', family),
    { kind: 'open', address: '/family/lists' })
  assert.deepEqual(classifyLink('https://family.nessie.works/app', family), { kind: 'open', address: '/family' })
})

test('a sign-in request names its team, or names it only in part, or names none', () => {
  assert.deepEqual(approvalTeam(approval(THERE)), THERE)
  assert.deepEqual(approvalTeam(approval(THERE).replace('/settings/', '/admin/')), THERE)
  assert.deepEqual(approvalTeam(approval(THERE).replace('/settings/', '/admin/personal/')), THERE)
  for (const query of ['authorize=a&approvalOrg=org-2', 'authorize=a&approvalTeam=team-2',
    'approvalOrg=org-2&approvalTeam=team-2', 'authorize=a&approvalOrg=&approvalTeam=team-2']) {
    assert.equal(approvalTeam(`/settings/security?${query}`), null, query)
  }
  for (const address of ['/settings/security?authorize=a', '/settings/security', '/settings/profile?approvalOrg=o',
    '/channels?approvalOrg=o&approvalTeam=t']) assert.equal(approvalTeam(address), undefined, address)
})

const setUp = (over: Partial<LinkHost> = {}) => {
  const { report, messages } = faults()
  const did: string[] = []
  const now = { signedIn: true, team: HERE }
  const router = new LinkRouter(CONFIG, {
    signedIn: () => now.signedIn,
    open: address => { did.push(`open ${address}`) },
    request: path => {
      did.push(`ask ${path}`)
      return Promise.resolve(answer({ team: { externalOrgId: THERE.organizationId, externalTeamId: THERE.teamId } }))
    },
    team: () => now.team,
    ownTeam: teamId => teamId === THERE.teamId ? { kind: 'uoa', ...THERE } : null,
    switchTeam: choice => {
      did.push(`switch ${choice.organizationId}/${choice.teamId}`)
      now.team = { organizationId: choice.organizationId, teamId: choice.teamId }
      return Promise.resolve(true)
    },
    refused: () => { did.push('refused') },
    failed: error => { did.push(`failed ${error instanceof Error ? error.message : ''}`) },
    signInReturned: () => { did.push('sign-in') },
    consentReturned: () => true,
    ownConsent: () => false,
    openOutside: url => { did.push(`outside ${url}`) },
    report, ...over,
  })
  return { router, did, now, messages }
}

test('a notification waits while the person writes, and the last one opens when they stop', () => {
  const { router, did } = setUp()
  router.receivePush(room(1))
  router.hold(true)
  router.receivePush(room(2))
  router.receivePush(room(3))
  assert.deepEqual(did, [`open ${room(1)}`])
  router.hold(false)
  assert.deepEqual(did, [`open ${room(1)}`, `open ${room(3)}`])
})

test('a link of another team looks the team up, moves there and then opens', async () => {
  const { router, did } = setUp()
  router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  await settled()
  assert.deepEqual(did, ['ask /api/hosts/team?host=acme.nessie.works&team=sales', 'switch org-2/team-2',
    'open /projects/p1'])
})

test('a widget opens its page in its own team, and nothing in a team the person has left', async () => {
  const { router, did } = setUp()
  router.receiveUrl('nessie://home-widget?path=%2Fprojects&team=team-2')
  await settled()
  router.receiveUrl('nessie://home-widget?path=%2Fprojects&team=team-9')
  await settled()
  assert.deepEqual(did, ['switch org-2/team-2', 'open /projects', 'refused'])
})

test('a link that names its team waits for a sign-in, and the next person never opens it', async () => {
  const { router, did, now } = setUp()
  now.signedIn = false
  router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  router.receivePush(approval(THERE))
  await settled()
  assert.deepEqual(did, [])
  now.signedIn = true
  router.resume()
  await settled()
  assert.deepEqual(did, ['switch org-2/team-2', `open ${approval(THERE)}`])
  now.signedIn = false
  router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  router.forget()
  now.signedIn = true
  router.resume()
  await settled()
  assert.equal(did.length, 2)
})

test('a sign-in request is answered in its own team, by every way it can arrive', async () => {
  const address = approval(THERE)
  const ways: ((router: LinkRouter) => void)[] = [
    router => router.receivePush(address),
    router => router.receiveUrl(`https://app.nessie.works${address}`),
  ]
  for (const arrive of ways) {
    const { router, did } = setUp()
    arrive(router)
    assert.ok(!did.some(step => step.startsWith('open')))
    await settled()
    assert.deepEqual(did, ['switch org-2/team-2', `open ${address}`])
  }
  const here = setUp()
  here.router.receivePush(approval(HERE))
  await settled()
  assert.deepEqual(here.did, [`open ${approval(HERE)}`])
})

test('a sign-in request does not open when its team cannot be entered or is named in part', async () => {
  const closed = setUp({ switchTeam: () => Promise.resolve(false) })
  closed.router.receivePush(approval(THERE))
  await settled()
  assert.deepEqual(closed.did, [])
  const partly = setUp()
  partly.router.receivePush('/settings/security?authorize=a&approvalTeam=team-2')
  await settled()
  assert.deepEqual(partly.did, ['refused'])
})

test('a later link wins over one whose team is still being looked up', async () => {
  let land: (response: Response) => void = () => undefined
  const { router, did } = setUp({ request: () => new Promise(resolve => { land = resolve }) })
  router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  router.receivePush(room(1))
  land(answer({ team: { externalOrgId: 'org-2', externalTeamId: 'team-2' } }))
  await settled()
  assert.deepEqual(did, [`open ${room(1)}`])
})

test('a team the person is not in, and a server that does not answer, are two different things', async () => {
  const stranger = setUp({ request: () => Promise.resolve(answer({ team: null })) })
  stranger.router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  await settled()
  assert.deepEqual(stranger.did, ['refused'])
  const offline = setUp({ request: () => Promise.reject(new Error('offline')) })
  offline.router.receiveUrl('https://acme.nessie.works/sales/projects/p1')
  await settled()
  assert.deepEqual(offline.did, ['failed offline'])
})

test('a consent that comes back before its screen waits for it, once', () => {
  const asked: string[] = []
  let ready = false
  const { router, messages } = setUp({ consentReturned: url => {
    asked.push(url)
    return ready ? true : null
  } })
  router.receiveUrl('nessie://consent/callback?state=SECRET')
  ready = true
  router.screenReady()
  router.screenReady()
  assert.equal(asked.length, 2)
  assert.deepEqual(messages(), [])
  const nobody = setUp({ consentReturned: () => false })
  nobody.router.receiveUrl('nessie://consent/callback?state=SECRET')
  assert.equal(nobody.messages().length, 1)
  assert.doesNotMatch(nobody.messages().join(), /SECRET/)
})

test('a link somebody wrote opens a page of the app or the browser, and finishes no sign-in or consent', async () => {
  const { router, did, messages } = setUp({ consentReturned: () => assert.fail('Nobody asked for this consent.') })
  router.follow(`https://app.nessie.works${room(1)}?message=m`)
  router.follow('https://example.com/page')
  router.follow('nessie://auth/callback?code=c')
  router.follow('nessie://consent/callback?state=s')
  router.follow('javascript:alert(1)')
  assert.deepEqual(did, [`open ${room(1)}?message=m`, 'outside https://example.com/page'])
  router.follow('https://acme.nessie.works/sales/projects/p1')
  await settled()
  assert.deepEqual(did.slice(2), ['ask /api/hosts/team?host=acme.nessie.works&team=sales',
    `switch ${THERE.organizationId}/${THERE.teamId}`, 'open /projects/p1'])
  assert.deepEqual(messages(), [])
})

test('a consent a native page started is its own, and a link that is none is reported without its text', () => {
  const own = setUp({ ownConsent: () => true, consentReturned: () => assert.fail('The page hears it itself.') })
  own.router.receiveUrl('nessie://consent/callback?state=s')
  assert.deepEqual(own.did, [])
  const { router, did, messages } = setUp()
  router.receiveUrl('nessie://auth/callback?code=c')
  router.receiveUrl('https://example.com/page')
  router.receiveUrl('nessie://other?token=SECRET')
  assert.deepEqual(did, ['sign-in', 'outside https://example.com/page'])
  assert.equal(messages().length, 1)
  assert.doesNotMatch(messages().join(), /SECRET/)
})
