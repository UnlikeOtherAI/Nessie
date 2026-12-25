import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../components/native-shell-presentation'
import type { NativeCopy } from '../i18n/native'
import type { NativeStackHistory, NativeStackMessage } from '../lib/native-stack'
import type { MeResponse } from './contract'
import {
  accountOf, answer, faults, FakeSessionModule, IPAD, IPHONE, meOf, room, settled, signedIn,
} from './core-fixtures'
import type { CoreLayout } from './navigation/address'
import { AppCore, type AppCoreConfig } from './navigation/app-core'
import { ShellChrome } from './navigation/chrome'
import type { SavedNavigation } from './navigation/controller'
import { defineMenu, menuRow, type MenuSource } from './navigation/menu-model'
import type { MenuSlot } from './navigation/menu-slots'
import { StackPublisher } from './navigation/stack-publisher'
import { SHELL_SLOTS } from './services'

const list = (root: MenuSlot, row: string): MenuSource => defineMenu<null>({
  id: root, root, read: () => Promise.resolve(null),
  draw: () => ({ id: root, label: root, entries: [menuRow('row', 'Row', row)] }),
})
const COPY = { creation: { openMenu: 'Create' } } as unknown as NativeCopy
const online = globalThis.fetch

/** A person of two teams, in the first or the second. */
const inTeam = (open: 1 | 2): MeResponse => meOf({
  team: `team-${open}`, organization: `org-${open}`,
  extra: {
    auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    uoaTeams: [1, 2].map(number => ({
      teamId: `team-${number}`, organizationId: `org-${number}`, label: `Team ${number}`, active: number === open,
    })),
  } as unknown as Partial<MeResponse>,
})

type Options = {
  layout?: CoreLayout
  saved?: SavedNavigation
  slots?: AppCoreConfig['slots']
  services?: AppCoreConfig['services']
  /** What the server says about this person's projects, which every start asks. */
  projects?: unknown[]
  fetch?: (path: string, method: string) => Promise<Response>
}

/** The core with the real iOS publisher, and nothing native or on the network behind it. */
const setUp = (t: TestContext, options: Options = {}) => {
  const { layout = IPHONE, projects = [], saved, slots, services, fetch: respond } = options
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const did: string[] = []
  const sent: NativeStackMessage[] = []
  const written: SavedNavigation[] = []
  const notices: string[] = []
  const granted = new Set<string>()
  let release: (() => void) | null = null
  globalThis.fetch = ((url: string, init?: { method?: string }) => {
    const path = url.replace('https://api.nessie.works', '')
    if (path === '/api/v1/tasks/projects') return Promise.resolve(answer(projects))
    return respond ? respond(path, init?.method ?? 'GET') : Promise.reject(new Error('offline'))
  }) as typeof fetch
  const core = new AppCore({
    links: {
      app: 'nessie', adminUrl: 'https://app.nessie.works', authCallbackUrl: 'nessie://auth/callback',
      consentCallbackUrl: 'nessie://consent/callback',
    },
    appName: 'Nessie', apiOrigin: 'https://api.nessie.works', session: module, layout, locale: 'en-GB', report,
    screens: {
      admit: grant => {
        granted.add(grant.owner ?? '')
        did.push(`admit ${grant.path}`)
      },
      retire: owner => { if (granted.delete(owner)) did.push('retire') },
      retireScope: generation => {
        granted.clear()
        did.push(`retireScope ${generation}`)
      },
      followsQuery: () => false,
      keepReads: (_origin, userId, teams) => {
        did.push(`keep reads of ${[userId, ...teams.map(({ teamId }) => teamId)].join(' ')}`)
      },
      accounts: () => undefined,
      adminScreen: (_owner, snapshot) => { did.push(`admin ${snapshot}`) },
    },
    presenter: new StackPublisher(message => {
      // No message may name a session that native code does not hold.
      const owners = message.t === 'home' ? [message.owner] : message.t === 'stack'
        ? message.entries.flatMap(({ kind, owner }) => kind === 'page' ? [owner ?? 'none'] : []) : []
      for (const owner of owners) assert.ok(granted.has(owner), `${message.t} names an unknown session`)
      sent.push(message)
    }, { copy: COPY, badges: {}, offers: { agent: false, project: false, ticket: false } }),
    chrome: new ShellChrome(DEFAULT_NATIVE_SHELL_PRESENTATION, DEFAULT_NATIVE_SHELL_PRESENTATION),
    menus: {
      '/comms': list('/comms', '/comms/inbox?view=all'), '/dev': list('/dev', '/dev/work'),
      '/admin': list('/admin', '/admin/agents'), '/settings': list('/settings', '/settings/profile'),
    },
    storage: {
      load: () => Promise.resolve(saved ?? null), save: value => { written.push(value) },
      clear: () => { did.push('clear') }, flush: () => { did.push('flush') },
    },
    folds: { load: () => Promise.resolve(), expanded: (_menu, _group, startsOpen) => startsOpen, set: () => undefined },
    forget: everything => { did.push(`forget ${everything ? 'everything' : 'the list'}`) },
    remember: () => { did.push('remember') },
    openOutside: url => { did.push(`outside ${url}`) }, ownConsent: () => false,
    ...(slots ? { slots } : {}), ...(services ? { services } : {}),
    release: run => {
      release = run
      return () => { release = null }
    },
  })
  core.onNotice(({ title }) => { notices.push(title) })
  t.after(() => {
    // Ends the timer that reads the open list again.
    core.setForeground(false)
    globalThis.fetch = online
  })
  const history = (): NativeStackHistory => {
    const last = sent.filter(({ t: kind }) => kind === 'stack').at(-1)
    assert.ok(last?.t === 'stack')
    return last
  }
  return {
    core, module, messages, did, sent, written, notices, history,
    addresses: () => history().entries.map(({ address }) => address),
    release: () => {
      const run = release
      release = null
      run?.()
    },
    start: async () => {
      module.prepare('restore', signedIn({ me: inTeam(1) }))
      await core.start()
    },
  }
}
const stackAsks = (id: string, value: string, columnRevision: number | null = null) =>
  ({ owner: 'stack', id, value, columnRevision })

test('the iPhone tab bar changes Focus only for a signed-in person', async t => {
  const changes: string[] = []
  const { core, start } = setUp(t, { slots: { ...SHELL_SLOTS,
    change: (_core, setting) => { changes.push(setting) },
  } })
  core.receive(stackAsks('bar', 'focus'))
  assert.deepEqual(changes, [])
  await start()
  core.selectTab('comms', '/comms')
  core.receive(stackAsks('bar', 'focus'))
  assert.deepEqual(changes, ['focus'])
})

test('the app opens at Channels without a page, and a tap is answered at once', async t => {
  const { core, start, addresses, history, messages } = setUp(t)
  await start()
  assert.deepEqual(addresses(), ['/channels'])
  core.receive(stackAsks('open', room(1), 1))
  assert.deepEqual(addresses(), ['/channels', room(1)])
  assert.equal(history().answered, 1)
  // The address that is open already: nothing changes, and the stack still hears its answer.
  core.receive(stackAsks('open', room(1), 2))
  assert.equal(history().answered, 2)
  core.receive(stackAsks('popped', history().entries[0]?.key ?? '', 3))
  assert.deepEqual(addresses(), ['/channels'])
  assert.deepEqual(messages(), [])
})

test('the bearer reaches native code only: no message, no history and no report holds it', async t => {
  const { core, module, start, sent, written, messages } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  module.emit(signedIn({ me: inTeam(1), token: 'bearer-2' }))
  core.selectTab('comms', '/comms')
  assert.ok(sent.length && written.length)
  assert.doesNotMatch(JSON.stringify([sent, written, messages()]), /bearer-/)
})

test('a renewal hands every open screen its new bearer and moves nothing', async t => {
  const { core, module, start, did, sent } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  const before = sent.length
  did.length = 0
  module.emit(signedIn({ me: inTeam(1), token: 'bearer-2' }))
  assert.deepEqual(did.sort(), ['admit /channels-home', `admit ${room(1)}`])
  assert.equal(sent.length, before)
})

test('a closed screen keeps its session until it has slid away', async t => {
  const { core, start, did, release } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  core.receive(stackAsks('back', ''))
  assert.ok(!did.includes('retire'))
  release()
  assert.equal(did.filter(step => step === 'retire').length, 1)
})

test('another team starts at its own Channels, and nothing of the last one is kept', async t => {
  const { core, module, start, did, addresses, history, written } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  module.prepare('switchTeam', signedIn({ me: inTeam(2), generation: 'g2' }))
  await core.switchTeam({ kind: 'uoa', organizationId: 'org-2', teamId: 'team-2' })
  assert.deepEqual(addresses(), ['/channels'])
  assert.equal(history().generation, 'g2')
  assert.ok(did.includes('retireScope g1') && did.includes('forget the list'))
  assert.equal(written.at(-1)?.scope.teamId, 'team-2')
  assert.doesNotMatch(JSON.stringify(written.at(-1)), new RegExp(room(1)))
})

test('signing out clears the screens, the history and what waited for a sign-in', async t => {
  const { core, module, start, did, sent } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  await core.signOut()
  assert.ok(module.calls.includes('signOut original'))
  assert.deepEqual(sent.at(-1), { t: 'reset', clearCached: true })
  assert.ok(did.includes('clear') && did.includes('forget everything') && did.includes('retireScope g1'))
  assert.equal(core.store.getState().phase, 'signed-out')
  assert.equal(core.back(), false)
  assert.equal(core.adminEntry(), null)
})

test('however a session ends, the device may hold no read of it any more', async t => {
  for (const [last, name] of [
    [{ kind: 'signed-out' }, 'signed out'], [{ kind: 'refused', code: 'ACCESS_REVOKED' }, 'refused'],
    [{ kind: 'reauthorise', code: 'INTERACTION_REQUIRED' }, 'must sign in again'],
  ] as const) {
    const { module, start, did } = setUp(t)
    await start()
    assert.ok(did.indexOf('keep reads of ada team-1') < did.indexOf('admit /channels-home'), name)
    module.emit(last)
    assert.ok(did.includes('keep reads of ') && did.includes('forget everything'), name)
    // The phone ends a running voice call with its generation, so an ending the server forces must say it too.
    assert.ok(did.includes('retireScope g1'), name)
  }
  // A cold start without a session, as after a new install over an older Keychain.
  const { core, module, did } = setUp(t)
  module.prepare('restore', { kind: 'signed-out' })
  await core.start()
  assert.ok(did.includes('keep reads of ') && did.includes('forget everything'))
})

test('the next account of the device opens when one signs out, at its own first screen', async t => {
  const { core, module, start, addresses } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  module.signedInHere = [accountOf(null, 'ada'), accountOf('b'.repeat(16), 'bea')]
  module.prepare('restore', signedIn({ slot: 'b'.repeat(16), generation: 'g2', me: meOf({ user: 'bea' }) }))
  await core.signOut()
  assert.equal(core.store.session()?.me.user.id, 'bea')
  assert.deepEqual(addresses(), ['/channels'])
})

test('signing out tells the server first, then ends the session, then drops what is left', async t => {
  const order: string[] = []
  const { core, module, start } = setUp(t, { slots: {
    ...SHELL_SLOTS,
    beforeSignOut: async running => { order.push(`bearer ${running.store.session()?.token ?? 'gone'}`) },
    forgetPerson: userId => { order.push(`${module.calls.at(-1) ?? ''}, forget ${userId}`) },
  } })
  await start()
  await core.signOut()
  assert.deepEqual(order, ['bearer bearer-1', 'signOut original, forget ada'])
})

test('a cold start returns to where the person was, and a push opens over it with its parents', async t => {
  const saved: SavedNavigation = {
    scope: { userId: 'ada', organizationId: 'org-1', teamId: 'team-1' },
    snapshot: { version: 1, selected: 'comms', stacks: { comms: ['/comms', '/comms/inbox?view=all'] } },
  }
  const first = setUp(t, { saved })
  await first.start()
  assert.deepEqual(first.addresses(), ['/comms', '/comms/inbox?view=all'])
  const second = setUp(t, { saved })
  second.core.links.receivePush(`${room(1)}/info`)
  await second.start()
  assert.deepEqual(second.addresses(), ['/channels', room(1), `${room(1)}/info`])
})

test('a sign-in request moves to its team, reaches the screen once and is written nowhere', async t => {
  const { core, module, start, sent, written, messages, addresses } = setUp(t)
  await start()
  module.prepare('switchTeam', signedIn({ me: inTeam(2), generation: 'g2' }))
  const address = '/settings/security?authorize=SECRET&approvalOrg=org-2&approvalTeam=team-2'
  core.links.receivePush(address)
  assert.ok(!addresses().includes('/settings/security'))
  await settled()
  assert.equal(module.calls.at(-1), 'switchTeam team-2')
  const entry = core.adminEntry()
  assert.equal(entry?.address, '/settings/security')
  assert.equal(entry?.intent, address)
  assert.doesNotMatch(JSON.stringify([sent, written, messages()]), /SECRET/)
  core.receive(stackAsks('open', room(1)))
  core.receive(stackAsks('back', ''))
  assert.equal(core.adminEntry()?.key, entry?.key)
  assert.equal(core.adminEntry()?.intent, undefined)
})

test('a team that cannot be opened now leaves the person where they are, and says so', async t => {
  const { core, module, start, notices, addresses } = setUp(t)
  await start()
  core.receive(stackAsks('open', room(1)))
  module.prepare('switchTeam', { kind: 'unavailable', status: 503 })
  await core.switchTeam({ kind: 'uoa', organizationId: 'org-2', teamId: 'team-2' })
  assert.equal(notices.length, 1)
  assert.match(notices[0] ?? '', /Nessie/)
  // Their account is fine: it is the team that did not open, and only one of the reasons asks for another try.
  for (const code of ['TEAM_SWITCH_UNAVAILABLE', 'TEAM_SWITCH_CONFLICT']) {
    module.prepare('switchTeam', { kind: 'refused', code })
    await core.switchTeam({ kind: 'uoa', organizationId: 'org-2', teamId: 'team-2' })
  }
  assert.match(notices[1] ?? '', /This team is unavailable/)
  assert.match(notices[2] ?? '', /Try again/)
  assert.deepEqual(addresses(), ['/channels', room(1)])
})

test('a link goes on once its team has a new proof, and an address of the entrance is no screen', async t => {
  const asked: string[] = []
  const { core, module, start, addresses, notices } = setUp(t, {
    slots: {
      ...SHELL_SLOTS,
      enter: (_core, address) => address.startsWith('/login'),
      reauthorise: async (running, choice, address) => {
        asked.push(`${choice.teamId} ${address ?? ''}`)
        module.prepare('exchange', signedIn({ me: inTeam(2), generation: 'g2' }))
        return running.store.exchange({ providerId: 'uoa', code: 'c', codeVerifier: 'v', redirectUri: 'r' }, false)
      },
    },
  })
  await start()
  core.navigation.open('/login?intent=add-account')
  assert.deepEqual(addresses(), ['/channels'])
  module.prepare('switchTeam', { kind: 'reauthorise', code: 'INTERACTION_REQUIRED' })
  const address = '/settings/security?authorize=a&approvalOrg=org-2&approvalTeam=team-2'
  core.links.receivePush(address)
  await settled()
  assert.deepEqual([asked, notices], [[`team-2 ${address}`], []])
  assert.equal(core.adminEntry()?.intent, address)
})

test('what runs for a session starts and stops with it', async t => {
  const did: string[] = []
  const { core, module, start } = setUp(t, { services: [{ name: 'probe', start: context => {
    did.push(`start ${context.session().me.context.teamId}`)
    return () => { did.push('stop') }
  } }] })
  await start()
  module.emit(signedIn({ me: inTeam(1), token: 'bearer-2' }))
  module.prepare('switchTeam', signedIn({ me: inTeam(2), generation: 'g2' }))
  await core.switchTeam({ kind: 'uoa', organizationId: 'org-2', teamId: 'team-2' })
  module.emit({ kind: 'signed-out' })
  assert.deepEqual(did, ['start team-1', 'stop', 'start team-2', 'stop'])
})

test('a call rings once, whatever is drawn after it', async t => {
  const calls: unknown[] = []
  const { core, start, addresses } = setUp(t, {
    slots: { ...SHELL_SLOTS, openCall: (_core, call) => { calls.push(call) } },
  })
  await start()
  core.links.receivePush(`${room(1)}?incomingCall=c1`)
  core.receive(stackAsks('open', `${room(1)}/info`))
  core.receive(stackAsks('back', ''))
  assert.deepEqual(calls, [{ id: 'c1', channel: room(1).split('/')[2], accept: false }])
  assert.deepEqual(addresses(), ['/channels', room(1)])
})

test('held access stands in front of every screen but billing, and goes when access is back', async t => {
  let answer: string | null = null
  let changed = (): void => undefined
  const { core, did, history, release, start } = setUp(t, { slots: { ...SHELL_SLOTS, access: {
    held: () => answer, changes: listener => { changed = listener },
    again: () => { did.push('asked') }, dismiss: () => { did.push('closed') },
  } } })
  await start()
  assert.equal(core.hold.getState(), null)
  answer = '{"title":"pausedTitle"}'
  changed()
  const hold = core.hold.getState()
  assert.equal(hold?.access, answer)
  assert.ok(did.includes('admit /billing-hold'))
  core.receive({ owner: hold?.owner ?? '', id: 'check-access', value: '' })
  assert.equal(did.at(-1), 'asked')
  core.navigation.open('/admin/billing')
  assert.equal(core.hold.getState(), null)
  core.navigation.back()
  assert.equal(core.hold.getState()?.access, answer)
  answer = null
  changed()
  assert.equal(core.hold.getState(), null)
  assert.deepEqual(history().entries.map(({ address }) => address), ['/channels'])
  release()
  assert.equal(did.at(-1), 'retire')
})

test('a row of a list opens its screen, and an Admin snapshot is drawn by the screen it was made for', async t => {
  const { core, start, did, addresses } = setUp(t)
  await start()
  core.selectTab('admin', '/admin')
  core.receive({ owner: 'menu//admin', id: 'open:/admin/agents', value: '' })
  assert.deepEqual(addresses(), ['/admin', '/admin/agents'])
  core.publishAdmin('{"path":"/admin/agents"}')
  core.publishAdmin('{"path":"/admin/secrets"}')
  assert.deepEqual(did.filter(step => step.startsWith('admin ')), ['admin {"path":"/admin/agents"}'])
})

test('an Admin screen with an older bearer gets the newer one without another renewal', async t => {
  const { core, module, start } = setUp(t)
  await start()
  module.emit(signedIn({ me: inTeam(1), token: 'bearer-2' }))
  assert.equal(await core.adminShell.renew('bearer-1'), 'bearer-2')
  assert.deepEqual(module.calls, ['restore last'])
  module.prepare('restore', signedIn({ me: inTeam(1), token: 'bearer-3' }))
  assert.equal(await core.adminShell.renew('bearer-2'), 'bearer-3')
})

test('a ticket is offered to somebody with a project, and an agent to somebody with Admin', async t => {
  const offers = async (projects: unknown[], me: MeResponse) => {
    const { core, module, start } = setUp(t, { projects })
    module.prepare('restore', signedIn({ me }))
    await start()
    await settled()
    return core.chrome.getState().creationOffers
  }
  assert.deepEqual(await offers([{ id: 'p1', name: 'Rocket' }], meOf()), { agent: true, project: true, ticket: true })
  assert.deepEqual(await offers([], meOf({ sections: ['projects'] })), { agent: false, project: true, ticket: false })
})

test('More’s order holds at once, is saved, and goes back when the server says no', async t => {
  let works = true
  const asked: string[] = []
  const { core, start, notices, messages } = setUp(t, { fetch: (path, method) => {
    asked.push(`${method} ${path}`)
    const order = ['projects', 'channels']
    return Promise.resolve(works ? answer(meOf({ order, extra: { ...inTeam(1), user: meOf({ order }).user } }))
      : answer({ code: 'NO' }, 500))
  } })
  await start()
  const first = () => core.navigation.getView().sections?.tabs[0]?.key
  const saving = core.reorder(['projects', 'channels'])
  assert.equal(first(), 'projects')
  await saving
  assert.deepEqual(asked, ['PATCH /api/auth/me/navigation-sections'])
  assert.equal(first(), 'projects')
  works = false
  const refused = core.reorder(['channels', 'projects'])
  assert.equal(first(), 'channels')
  await refused
  assert.equal(first(), 'projects')
  assert.equal(notices.length, 1)
  assert.equal(messages().length, 1)
})

test('beside its sections, the one a person stands in keeps its screen, and leaves Your settings', async t => {
  const { core, start, addresses } = setUp(t, { layout: IPAD })
  await start()
  core.receive(stackAsks('open', room(1)))
  core.receive(stackAsks('section', 'channels', 1))
  assert.equal(addresses().at(-1), room(1))
  core.receive(stackAsks('open', '/settings/profile'))
  // Back to the room that stood beside the list, not to an empty detail.
  core.receive(stackAsks('section', 'channels', 2))
  assert.deepEqual(addresses(), [room(1)])
})

test('a service hears when the app leaves the front and comes back', async t => {
  const { core, start, did } = setUp(t)
  await start()
  const heard: boolean[] = []
  const stop = core.context().onForeground(foreground => { heard.push(foreground) })
  core.setForeground(false)
  assert.ok(did.includes('flush'))
  core.setForeground(true)
  stop()
  core.setForeground(false)
  assert.deepEqual(heard, [false, true])
})
