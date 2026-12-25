import assert from 'node:assert/strict'
import test from 'node:test'
import type { MeResponse, SessionOutcome, TeamChoice } from './contract'
import {
  accountOf, answer, FakeClock, FakeSecretKeep, FakeSessionModule, faults, IPHONE, meOf, settled, signedIn,
} from './core-fixtures'
import { NavigationController } from './navigation/controller'
import { createSessionRequest } from './session/request'
import { SessionStore } from './session/store'
import { Entrance, type EntranceCore } from './sign-in/entrance'
import { invitationsOf } from './sign-in/invitations'
import { kindsFor, suggestedAddress, type NewTeam } from './sign-in/new-team'
import { TeamList, teamRows } from './sign-in/team-list'
import { signInCopy } from './sign-in/copy'

type TeamRow = { id: string; family?: boolean }
const WORK: TeamRow = { id: 'team-1' }
const HOME: TeamRow = { id: 'home', family: true }
const INVITE = { inviteId: 'i1', organizationId: 'org-9', teamId: 'team-9', teamName: 'Sales', orgName: 'Acme' }

/** A person of the provider: the teams they can reach, and the one that is open. */
const personOf = (
  open: TeamRow, teams: TeamRow[] = [open], extra: Partial<MeResponse> = {}, user = 'ada',
): MeResponse => {
  const me = meOf({
    user, team: open.id, organization: `org-${open.id}`,
    extra: {
      auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
      uoaTeams: teams.map(({ family, id }) => ({
        teamId: id, organizationId: `org-${id}`, label: `Team ${id}`, active: id === open.id,
        interface: family ? 'family' : 'work',
      })), ...extra,
    } as unknown as Partial<MeResponse>,
  })
  return { ...me, context: { ...me.context, teamInterface: open.family ? 'family' : 'work' } }
}
const pick = ({ auth, uoaTeams }: MeResponse) => ({ auth, uoaTeams })
const sessionIn = (open: TeamRow, teams?: TeamRow[], extra?: Partial<MeResponse>): SessionOutcome =>
  signedIn({ me: personOf(open, teams, extra), generation: `in ${open.id}` })

const setUp = ({ app = 'nessie', respond, publicly, openBrowser = () => Promise.resolve() }: {
  app?: 'nessie' | 'family'; respond?: (path: string, body: unknown) => Response
  publicly?: (url: string, body?: object) => Promise<Response>; openBrowser?: (url: string) => Promise<void>
} = {}) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report, new FakeClock())
  const notices: string[] = []
  const opened: string[] = []
  const asked: string[] = []
  const entrance = new Entrance({
    app, apiOrigin: 'https://api.nessie.works', callbackUrl: 'nessie://auth/callback', report,
    secrets: new FakeSecretKeep(), random: count => new Uint8Array(count).fill(asked.length + 1),
    browse: (_url, callbackUrl, state) => Promise.resolve({
      kind: 'callback', callbackUrl: `${callbackUrl}?state=${state}&code=c`,
    }),
    fetch: publicly ?? (() => Promise.resolve(answer({ authorizeUrl: 'https://id.example.com/' }))), openBrowser,
    theme: () => 'nessie', language: () => Promise.resolve(null),
  })
  const navigation = new NavigationController({
    app, layout: IPHONE, locale: 'en-GB', save: () => undefined, enter: address => entrance.enter(address),
  })
  const link = navigation.link
  navigation.link = address => {
    opened.push(address)
    link(address)
  }
  const core: EntranceCore = {
    store, navigation, adminShell: { notice: ({ title }) => { notices.push(title) } },
    request: createSessionRequest(store, '', (path, { body }) => {
      asked.push(path)
      return Promise.resolve(respond?.(path, body ? JSON.parse(body) : null) ?? answer({}, 404))
    }),
    // As the core does it, without the words for the other outcomes.
    switchTeam: async (choice, address) => {
      const outcome = await store.switchTeam(choice)
      return outcome.kind === 'reauthorise' ? await entrance.reauthorise(choice, address) ?? outcome : outcome
    },
  }
  entrance.attach(core)
  let running = ''
  store.subscribe(({ next }) => {
    if (next.phase !== 'signed-in') return
    navigation.begin(next.session)
    if (next.session.generation === running) return
    running = next.session.generation
    entrance.service.start({} as Parameters<typeof entrance.service.start>[0])
  })
  return {
    asked, core, entrance, messages, module, navigation, notices, opened, store,
    signIn: async (outcome: SessionOutcome = sessionIn(WORK)) => {
      module.prepare('restore', outcome)
      await store.restore()
      await settled()
    },
  }
}

test('an invitation from before the sign-in tells the provider its team and opens it afterwards', async () => {
  const { entrance, module, signIn, store } = setUp()
  assert.ok(entrance.enter('/login?uoa_invite_org=org-9&uoa_invite_team=team-9'))
  assert.deepEqual(entrance.intent(), { kind: 'sign-in', team: { organizationId: 'org-9', teamId: 'team-9' } })
  module.prepare('switchTeam', sessionIn({ id: 'team-9' }))
  await signIn()
  assert.deepEqual(module.calls, ['restore last', 'switchTeam team-9'])
  assert.equal(store.session()?.me.context.teamId, 'team-9')
  assert.deepEqual([entrance.getState(), entrance.intent()], [null, { kind: 'sign-in' }])
})

test('an invitation while signed in opens at once, and a message link goes on to its message', async () => {
  const { entrance, module, opened, signIn } = setUp()
  await signIn()
  const message = '/channels/c1/threads/t1?message=m1'
  module.prepare('switchTeam', sessionIn({ id: 'team-9' }))
  assert.ok(entrance.enter(`/login?${new URLSearchParams({ org: 'org-9', team: 'team-9', chat: message })}`))
  assert.deepEqual(entrance.getState(), { kind: 'opening', name: null, home: false, failed: false })
  await settled()
  assert.deepEqual([opened, entrance.getState()], [[message], null])
})

test('a message link opens a team of an account that belongs to this server', async () => {
  const local = (open: string): SessionOutcome => signedIn({ generation: open, me: meOf({ team: open, extra: {
    memberships: [{ organizationId: 'org-1', projects: [{ projectId: 'p1', teams: [
      { teamId: 'team-1', teamName: 'One' }, { teamId: 'team-2', teamName: 'Two' },
    ] }] }],
  } as unknown as Partial<MeResponse> }) })
  const { core, entrance, module, opened, signIn } = setUp()
  await signIn(local('team-1'))
  const choices: TeamChoice[] = []
  const { switchTeam } = core
  core.switchTeam = (choice, address) => {
    choices.push(choice)
    return switchTeam(choice, address)
  }
  module.prepare('switchTeam', local('team-2'))
  const message = '/channels/c1/threads/t1?message=m1'
  entrance.enter(`/login?${new URLSearchParams({ org: 'org-1', team: 'team-2', chat: message })}`)
  await settled()
  assert.deepEqual(choices, [{ kind: 'local', organizationId: 'org-1', projectId: 'p1', teamId: 'team-2' }])
  assert.deepEqual(opened, [message])
})

test('nobody is asked whether Nessie is for their family or their work: the app they installed says it', async () => {
  const work = setUp()
  const first = sessionIn(WORK)
  await work.signIn(first.kind === 'signed-in' ? { ...first, session: { ...first.session, firstSignIn: true } } : first)
  assert.deepEqual([work.entrance.getState(), work.opened, work.asked], [null, [], []])
})

test('a code from another device signs in, and its screen goes once a team is open', async () => {
  const { entrance, module, store } = setUp()
  module.prepare('restore', { kind: 'signed-out' })
  await store.restore()
  entrance.openCode()
  module.prepare('redeemCode', { kind: 'signed-out', code: 'LOGIN_CODE_INVALID' }, sessionIn(WORK))
  assert.equal((await store.redeemCode('spent')).kind, 'signed-out')
  assert.deepEqual(entrance.getState(), { kind: 'code' })
  await store.redeemCode('code')
  await settled()
  assert.equal(store.session()?.me.context.teamId, WORK.id)
  assert.equal(entrance.getState(), null)
  assert.equal(module.calls.join(' ').includes('spent'), false)
})

test('an address of the entrance never reaches the history, whatever it says', async () => {
  const { entrance, navigation, notices, signIn } = setUp()
  await signIn()
  const before = navigation.getView().state
  for (const address of ['/login', '/login?uoa_invite_org=only', '/login?sso_intent=abc', '/bootstrap?token=t']) {
    navigation.open(address)
    navigation.link(address)
  }
  assert.equal(navigation.getView().state, before)
  assert.equal(entrance.getState(), null)
  assert.equal(new Set(notices).size, 2)
  assert.equal(entrance.enter('/channels'), false)
})

test('an organisation’s own sign-in link is finished in the browser, signed in here or not', async () => {
  const ssoIntent = 'i'.repeat(43)
  const page = `https://nessie.works/login?sso_intent=${ssoIntent}`
  const sent: [string, object | undefined][] = []
  const pages: string[] = []
  const { entrance, signIn } = setUp({
    publicly: (url, body) => {
      sent.push([url, body])
      return Promise.resolve(answer({ browserSignInUrl: page }))
    },
    openBrowser: url => {
      pages.push(url)
      return Promise.resolve()
    },
  })
  const link = `/login?sso_intent=${ssoIntent}`
  assert.ok(entrance.enter(link))
  assert.deepEqual(entrance.getState(), { kind: 'browser', ssoIntent })
  // The app was still starting: the session that opens beneath the link leaves it where it is.
  await signIn()
  assert.equal(entrance.getState()?.kind, 'browser')
  assert.equal(await entrance.continueInBrowser(), null)
  assert.deepEqual(sent, [['https://api.nessie.works/api/auth/enterprise-sso/browser-entry', { ssoIntent }]])
  assert.deepEqual([pages, entrance.getState()], [[page], null])
})

test('a browser that does not open leaves the link on the screen, and no report repeats it', async () => {
  const ssoIntent = 'i'.repeat(43)
  const answers = [
    () => Promise.reject(new TypeError(`no answer for ${ssoIntent}`)),
    () => Promise.resolve(answer({ code: 'BROWSER_SIGN_IN_UNAVAILABLE' }, 503)),
    () => Promise.resolve(answer({ browserSignInUrl: `https://nessie.works/login?sso_intent=${ssoIntent}` })),
    () => Promise.resolve(answer({ browserSignInUrl: 'nessie://auth/callback' })),
  ]
  const { entrance, messages } = setUp({
    publicly: () => answers.shift()?.() ?? assert.fail(),
    openBrowser: url => Promise.reject(new Error(`Unable to open URL: ${url}`)),
  })
  entrance.enter(`/login?sso_intent=${ssoIntent}`)
  const reasons: (string | undefined)[] = []
  while (answers.length > 0) reasons.push((await entrance.continueInBrowser())?.reason)
  assert.deepEqual(reasons, ['offline', 'unavailable', 'failed', 'failed'])
  assert.equal(entrance.getState()?.kind, 'browser')
  assert.equal(messages().length, 2)
  assert.ok(messages().every(message => !message.includes(ssoIntent)))
  entrance.close()
  assert.equal(entrance.getState(), null)
})

test('a team that cannot be opened says so, tries again, and lets the person go back', async () => {
  const { entrance, module, signIn, store } = setUp()
  await signIn()
  module.prepare('switchTeam', { kind: 'unavailable', status: null }, { kind: 'refused', code: 'FORBIDDEN' })
  entrance.enter('/login?uoa_invite_org=org-9&uoa_invite_team=team-9')
  await settled()
  assert.deepEqual(entrance.getState(), { kind: 'opening', name: null, home: false, failed: true })
  entrance.retry()
  await settled()
  entrance.close()
  assert.equal(entrance.getState(), null)
  assert.equal(store.session()?.me.context.teamId, 'team-1')
})

test('a team that wants a new proof asks the provider for it, and opens where the person was going', async () => {
  const { entrance, module, opened, signIn } = setUp()
  await signIn()
  module.prepare('switchTeam', { kind: 'reauthorise', code: 'SSO_TEAM_REAUTH_REQUIRED' })
    .prepare('exchange', sessionIn({ id: 'team-9' }))
  await entrance.open({ choice: { kind: 'uoa', organizationId: 'org-9', teamId: 'team-9' }, address: '/projects/p1' })
  assert.deepEqual(module.calls.slice(1), ['switchTeam team-9', 'exchange uoa'])
  assert.deepEqual([opened, entrance.getState()], [['/projects/p1'], null])
})

test('the family app moves on from a work team, once, and says when there is no family', async () => {
  const { entrance, module, signIn } = setUp({ app: 'family' })
  module.prepare('switchTeam', sessionIn(HOME, [WORK, HOME]))
  await signIn(sessionIn(WORK, [WORK, HOME]))
  assert.deepEqual([module.calls.at(-1), entrance.getState()], ['switchTeam home', null])

  const stuck = setUp({ app: 'family' })
  // The server answers with the same team again. The app says so instead of asking for ever.
  stuck.module.prepare('switchTeam', sessionIn(WORK, [WORK, HOME]))
  await stuck.signIn(sessionIn(WORK, [WORK, HOME]))
  assert.equal(stuck.module.calls.filter(call => call.startsWith('switchTeam')).length, 1)
  assert.deepEqual(stuck.entrance.getState(), { kind: 'opening', name: 'Team home', home: true, failed: true })

  const none = setUp({ app: 'family' })
  await none.signIn()
  assert.deepEqual(none.entrance.getState(), { kind: 'homeless' })
  none.entrance.addAccount()
  none.entrance.close()
  assert.deepEqual(none.entrance.getState(), { kind: 'homeless' })
})

test('an invitation to a team of the other app is not opened', async () => {
  const { entrance, module, notices, signIn } = setUp()
  await signIn(sessionIn(WORK, [WORK, HOME]))
  entrance.enter('/login?uoa_invite_org=org-home&uoa_invite_team=home')
  await settled()
  assert.deepEqual([module.calls, entrance.getState(), notices.length], [['restore last'], null, 1])
})

const DRAFT: NewTeam = {
  kind: 'organisation', name: ' Acme ', address: 'acme', region: 'UK', idempotencyKey: 'k'.repeat(16), language: 'cs',
}
test('a new organisation is made, opened, and given its region in its own session', async () => {
  const sent: [string, unknown][] = []
  const { entrance, module, opened, signIn, store } = setUp({ respond: (path, body) => {
    sent.push([`${path} in ${store.session()?.me.context.teamId}`, body])
    return answer({ externalOrgId: 'org-9', externalTeamId: 'team-9' })
  } })
  await signIn()
  module.prepare('switchTeam', sessionIn({ id: 'team-9' }))
  await entrance.make(DRAFT)
  assert.deepEqual(sent, [
    ['/api/v1/identity/teams/organizations in team-1',
      { name: 'Acme', idempotencyKey: DRAFT.idempotencyKey, slug: 'acme', language: 'cs' }],
    ['/api/v1/billing-platform/billing/region in team-9', { region: 'UK' }],
  ])
  assert.deepEqual(opened, ['/admin/billing?billing_region=created'])
})

test('a region that could not be set is asked for on the billing page', async () => {
  const { entrance, module, opened, signIn } = setUp({ respond: path => path.endsWith('/region')
    ? answer({ code: 'FORBIDDEN' }, 403) : answer({ externalOrgId: 'org-9', externalTeamId: 'team-9' }) })
  await signIn()
  module.prepare('switchTeam', sessionIn({ id: 'team-9' }))
  await entrance.make(DRAFT)
  assert.deepEqual(opened, ['/admin/billing?billing_region=unset'])
})

test('a refused creation leaves the person in the form', async () => {
  const { entrance, module, signIn } = setUp({ respond: () => answer({ code: 'ORG_SLUG_TAKEN' }, 409) })
  await signIn()
  entrance.openCreate()
  await assert.rejects(entrance.make(DRAFT), /ORG_SLUG_TAKEN/)
  assert.deepEqual([entrance.getState(), module.calls], [{ kind: 'create' }, ['restore last']])
})

test('each app makes its own kind of team, and only an owner or admin adds one here', () => {
  assert.deepEqual(kindsFor('family', true), ['family'])
  assert.deepEqual(kindsFor('nessie', true), ['team', 'organisation'])
  assert.deepEqual(kindsFor('nessie', false), ['organisation'])
  assert.equal(suggestedAddress('  Příliš žluťoučký & Co. '), 'prilis-zlutoucky-co')
  assert.equal(suggestedAddress('…'), '')
})

test('the session says why it ended, unless the person ended it', async () => {
  const { entrance, module, signIn, store } = setUp()
  const copy = signInCopy('en-GB')
  await signIn()
  module.emit({ kind: 'signed-out' })
  assert.equal(entrance.why(store.getState()), copy.signIn.ended)
  await signIn()
  module.emit({ kind: 'signed-out', code: 'ACCOUNT_DEACTIVATED' })
  assert.equal(entrance.why(store.getState()), copy.reasons.deactivated)
  await signIn()
  await store.signOut(null)
  assert.equal(entrance.why(store.getState()), null)
})

test('the list holds the teams of every account once, the open one first', () => {
  const grace = {
    ...accountOf('0123456789abcdef', 'grace'), ...pick(personOf({ id: 'team-7' }, undefined, {}, 'grace')),
  }
  const rows = teamRows(personOf({ id: 'team-2' }, [WORK, { id: 'team-2' }, HOME]), [
    { ...accountOf('1111111111111111', 'ada'), ...pick(personOf(WORK)) }, grace,
    { ...grace, slot: '2222222222222222' },
  ], 'nessie')
  assert.deepEqual(rows.map(({ account, id }) => [account?.user.id ?? null, id]),
    [[null, 'team-2'], [null, 'team-1'], ['grace', 'team-7']])
})

test('a row of another account opens that account, and an invitation is accepted or declined', async () => {
  const invited = personOf(WORK, [WORK], { uoaPendingInvites: [INVITE] } as Partial<MeResponse>)
  const answers: string[] = []
  const { core, entrance, module, signIn } = setUp({ respond: path => {
    answers.push(path)
    if (path === '/api/auth/me') return answer(invited)
    return answer({ organizationId: 'org-9', teamId: 'team-9' })
  } })
  module.signedInHere = [{
    ...accountOf('0123456789abcdef', 'grace'), ...pick(personOf({ id: 'team-7' }, undefined, {}, 'grace')),
  }]
  await signIn(sessionIn(WORK, [WORK], { uoaPendingInvites: [INVITE] } as Partial<MeResponse>))
  let closed = 0
  const { report, messages } = faults()
  const list = new TeamList({
    owner: 'o1', core: { ...core, chrome: { teamPicture: ({ image }) => image } },
    entrance, app: 'nessie', copy: signInCopy('en-GB'), report, close: () => { closed += 1 },
  })
  await list.load()
  const { model, revision } = list.getSnapshot() ?? assert.fail()
  assert.deepEqual(model.teams.map(({ detail, id, selected }) => [id, detail, selected]),
    [['current:team-1', undefined, true], ['grace:team-7', 'grace@example.com', false]])
  assert.deepEqual(model.invitations.map(({ title }) => title), ['Sales · Acme'])
  // A press on a list that has moved on is dropped.
  list.press('grace:team-7', revision - 1)
  assert.equal(list.getSnapshot()?.model.busy, false)

  list.press('decline/invite/i1')
  while (list.getSnapshot()?.model.busy) await settled()
  assert.deepEqual(answers.filter(path => path.includes('invitations')),
    ['/api/v1/identity/team/invitations/i1/decline'])
  module.prepare('restore', signedIn({ me: personOf({ id: 'team-7' }, undefined, {}, 'grace'), generation: 'grace' }))
  list.press('grace:team-7')
  await settled()
  assert.deepEqual([closed, module.calls.at(-1), messages()], [1, 'restore 0123456789abcdef', []])
})

test('each app lists its own invitations', () => {
  const me = personOf(WORK, [WORK], {
    uoaPendingInvites: [INVITE, { ...INVITE, inviteId: 'i2', interface: 'family' }],
  } as Partial<MeResponse>)
  assert.deepEqual(invitationsOf(me, 'work').map(({ inviteId }) => inviteId), ['i1'])
  assert.deepEqual(invitationsOf(me, 'family').map(({ inviteId }) => inviteId), ['i2'])
})
