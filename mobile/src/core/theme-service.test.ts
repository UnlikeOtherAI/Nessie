import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateOrganizationTheme, OrganizationThemeSchema } from '@nessie/schemas/organization-theme'
import { DEFAULT_NATIVE_SHELL_PRESENTATION } from '../components/native-shell-presentation'
import { answer, faults, FakeSessionModule, IPAD, IPHONE, meOf, settled, signedIn } from './core-fixtures'
import type { CoreServiceContext, MeResponse } from './contract'
import { ShellChrome } from './navigation/chrome'
import { NavigationController } from './navigation/controller'
import { SessionStore } from './session/store'
import palettes from './theme/palettes.generated.json'
import { ThemeWatch } from './theme/service'

const OURS = '00000000-0000-4000-8000-000000000001'
const LOGO = 'iVBORw0KGgoA'
const uploaded = {
  id: OURS, scope: 'team',
  manifest: {
    version: 1, name: 'Ours', appearance: 'dark', logos: { team: 'team.png' },
    colors: Object.fromEntries(Object.entries(palettes.themes.midnight)
      .filter(([name]) => name !== 'color-scheme').map(([name, value]) => [name, seeThrough(value)])),
  },
  logos: { team: { data: LOGO, width: 40, height: 40 } },
}
const catalogue = (over: Record<string, unknown> = {}) => ({
  themes: [], organizationDefault: null, teamDefault: null, effectiveDefault: 'nessie',
  canManageOrganization: false, canManageTeam: false, ...over,
})
const BRAND = { appearance: 'light', accent: '#1a73e8', surface: '#ffffff', sidebar: null }

/** A theme file writes a see-through colour as a hex and an alpha. */
function seeThrough(value: string): unknown {
  const [red, green, blue, alpha] = /^rgba\((.+)\)$/.exec(value)?.[1]?.split(',').map(Number) ?? []
  if (red === undefined || green === undefined || blue === undefined || alpha === undefined) return value
  return { hex: `#${[red, green, blue].map(part => part.toString(16).padStart(2, '0')).join('')}`, alpha }
}

const wearing = (theme?: string, focusModeEnabled = false): MeResponse => {
  const me = meOf()
  return { ...me, user: { ...me.user, preferences: { ...me.user.preferences, theme, focusModeEnabled } } } as MeResponse
}

const setUp = async (me: MeResponse, {
  app = 'nessie' as 'nessie' | 'family', layout = IPHONE, chrome = DEFAULT_NATIVE_SHELL_PRESENTATION,
} = {}) => {
  const module = new FakeSessionModule()
  const { report, messages } = faults()
  const store = new SessionStore(module, report)
  const look = new ShellChrome(chrome, DEFAULT_NATIVE_SHELL_PRESENTATION)
  const navigation = new NavigationController({ app, layout, locale: 'en-GB', save: () => {} })
  module.prepare('restore', signedIn({ me }))
  await store.restore()
  const session = () => {
    const now = store.session()
    assert.ok(now)
    return now
  }
  navigation.begin(session())
  const answers: Record<string, () => Response> = {
    '/api/v1/identity/themes': () => answer(catalogue()),
    '/api/v1/identity/organizations/current': () => answer({ theme: null }),
    '/api/v1/identity/team/avatar': () => new Response('', { headers: { 'x-uoa-avatar-source': 'generated' } }),
  }
  const read: string[] = []
  let device = { dark: false, changed: () => {} }
  let front: (foreground: boolean) => void = () => {}
  const context: CoreServiceContext = {
    session, navigation,
    request: path => {
      read.push(path)
      const reply = answers[path]
      assert.ok(reply, path)
      return Promise.resolve(reply())
    },
    onForeground: listener => {
      front = listener
      return () => { front = () => {} }
    },
  }
  const watch = new ThemeWatch({
    app, platform: 'ios', report, dark: () => device.dark,
    onDark: changed => {
      device = { ...device, changed }
      return () => { device = { ...device, changed: () => {} } }
    },
    evaluate: theme => theme ? evaluateOrganizationTheme(OrganizationThemeSchema.parse(theme)) : null,
  })
  watch.attach({ chrome: look, navigation, store })
  const rest = async () => {
    await settled()
    await settled()
  }
  return {
    answers, chrome: look, messages, navigation, read, rest,
    header: () => look.getState().phoneHeaderSurface, state: () => look.getState(),
    start: () => watch.service.start(context), signIn: watch.signInTheme,
    learn: (next: MeResponse) => { store.learnMe(session().generation, next) },
    dark: (dark: boolean) => {
      device = { ...device, dark }
      device.changed()
    },
    foreground: () => { front(true) },
  }
}

test('a theme the person chose is drawn before the server is asked', async () => {
  const { header, messages, rest, start, state } = await setUp(wearing('forest'))
  start()
  assert.equal(header(), palettes.themes.forest.rail)
  assert.equal(state().themed, true)
  await rest()
  assert.deepEqual(messages(), [])
})

test('a person who chose nothing sees what the team chose, and nothing before that is known', async () => {
  const { answers, header, rest, start, state } = await setUp(wearing())
  answers['/api/v1/identity/themes'] = () => answer(catalogue({ effectiveDefault: 'ocean' }))
  start()
  assert.deepEqual(state(), DEFAULT_NATIVE_SHELL_PRESENTATION)
  await rest()
  assert.equal(header(), palettes.themes.ocean.rail)
})

test('the organisation has colours of its own', async () => {
  const { answers, header, rest, start } = await setUp(wearing('organization'))
  answers['/api/v1/identity/organizations/current'] = () => answer({ theme: BRAND })
  start()
  await rest()
  assert.equal(header(), evaluateOrganizationTheme(OrganizationThemeSchema.parse(BRAND)).tokens.rail)
})

test('the page of the identity service wears what the app does, as far as it can', async () => {
  const { answers, learn, rest, signIn, start } = await setUp(wearing('forest'))
  answers['/api/v1/identity/organizations/current'] = () => answer({ theme: BRAND })
  assert.equal(signIn(), 'nessie')
  const stop = start()
  assert.equal(signIn(), 'forest')
  await rest()
  // Only Nessie knows an organisation's colours, so a page as light as theirs stands in.
  learn(wearing('organization'))
  assert.equal(signIn(), 'daylight')
  stop()
  assert.equal(signIn(), 'nessie')
})

test('a theme uploaded since the catalogue was read is asked for once', async () => {
  const { learn, read, rest, start, state } = await setUp(wearing('forest'))
  start()
  await rest()
  learn(wearing(`custom:${OURS}`))
  await rest()
  // It is not there: the team's default stands in, and nobody asks for ever.
  assert.equal(state().phoneHeaderSurface, palettes.navigation.nessie.rail)
  assert.equal(read.filter(path => path.endsWith('/themes')).length, 2)
})

test('an uploaded theme is drawn with its team picture, which goes when the theme does', async () => {
  const { answers, header, learn, messages, rest, start, state } = await setUp(wearing(`custom:${OURS}`))
  answers['/api/v1/identity/themes'] = () => answer(catalogue({ themes: [uploaded] }))
  start()
  await rest()
  assert.deepEqual(messages(), [])
  assert.equal(header(), palettes.themes.midnight.rail)
  assert.equal(state().teamAvatarUrl, `data:image/png;base64,${LOGO}`)
  learn(wearing('forest'))
  assert.equal(state().teamAvatarUrl, null)
})

test('a picture somebody uploaded for the team stands before the one of its theme', async () => {
  const me = {
    ...wearing(`custom:${OURS}`), auth: { providerId: 'uoa', providerType: 'uoa', autoRedirectToSso: false },
    uoaTeams: [{
      teamId: 'team-1', organizationId: 'org-1', label: 'Design', active: true,
      avatarImageUrl: 'https://id.example.com/teams/team-1/avatar',
    }],
  } as unknown as MeResponse
  const { answers, chrome, read, rest, start, state } = await setUp(me)
  answers['/api/v1/identity/themes'] = () => answer(catalogue({ themes: [uploaded] }))
  chrome.learn(me, 'work')
  const before = state().teamAvatarUrl
  start()
  await rest()
  assert.equal(state().teamAvatarUrl, `data:image/png;base64,${LOGO}`)
  answers['/api/v1/identity/team/avatar'] = () => new Response('', { headers: { 'x-uoa-avatar-source': 'uploaded' } })
  chrome.learn(me, 'work')
  assert.equal(read.filter(path => path.endsWith('/avatar')).length, 1)
  chrome.pictureReplaced('team')
  await rest()
  const [first, second] = [before, state().teamAvatarUrl].map(url => new URL(url ?? ''))
  assert.equal(second?.pathname, '/teams/team-1/avatar')
  assert.notEqual(second?.searchParams.get('v'), first?.searchParams.get('v'))
  assert.equal(read.filter(path => path.endsWith('/avatar')).length, 2)
})

test('the family app follows the device while its themes cannot be read', async () => {
  const { answers, dark, header, rest, start } = await setUp(wearing(), { app: 'family' })
  answers['/api/v1/identity/themes'] = () => new Response('', { status: 503 })
  start()
  assert.equal(header(), palettes.family.main)
  await rest()
  dark(true)
  assert.equal(header(), palettes.familyDark.main)
})

test('light and dark follow the device at once', async () => {
  const { dark, header, rest, start } = await setUp(wearing('system'))
  start()
  await rest()
  assert.equal(header(), palettes.themes.daylight.rail)
  dark(true)
  assert.equal(header(), palettes.themes.midnight.rail)
})

test('focus mode is drawn as soon as the person has it', async () => {
  const { header, learn, rest, start } = await setUp(wearing('forest'))
  start()
  await rest()
  learn(wearing('forest', true))
  assert.equal(header(), palettes.focusChrome.rail)
})

test('the colours of the last run stay while the server cannot be asked', async () => {
  const last = { ...DEFAULT_NATIVE_SHELL_PRESENTATION, phoneHeaderSurface: '#010203', themed: true }
  const { answers, foreground, header, messages, rest, start } = await setUp(wearing(), { chrome: last })
  answers['/api/v1/identity/themes'] = () => answer({ code: 'UNAVAILABLE' }, 503)
  start()
  await rest()
  assert.equal(header(), '#010203')
  assert.deepEqual(messages(), ['The server answered 503 (UNAVAILABLE).'])
  answers['/api/v1/identity/themes'] = () => answer(catalogue({ effectiveDefault: 'rose' }))
  foreground()
  await rest()
  assert.equal(header(), palettes.themes.rose.rail)
})

test('without colours of a last run, the ordinary theme stands in for a catalogue that cannot be read', async () => {
  const { answers, header, rest, start } = await setUp(wearing())
  answers['/api/v1/identity/themes'] = () => answer({ code: 'UNAVAILABLE' }, 503)
  start()
  await rest()
  assert.equal(header(), palettes.navigation.nessie.rail)
})

test('leaving the appearance page reads the themes again', async () => {
  const { navigation, read, rest, start } = await setUp(wearing('forest'))
  start()
  await rest()
  navigation.open('/settings/appearance')
  await rest()
  assert.equal(read.length, 2)
  navigation.back()
  await rest()
  assert.equal(read.length, 4)
})

test('Classic changes when a list comes to stand beside the screen', async () => {
  const { header, navigation, rest, start } = await setUp(wearing('nebula'))
  start()
  await rest()
  assert.equal(header(), palettes.nebulaPhone.rail)
  navigation.setLayout(IPAD)
  assert.equal(header(), palettes.navigation.nebula.rail)
})

test('a stopped service draws nothing more', async () => {
  const { dark, header, rest, start } = await setUp(wearing('system'))
  const stop = start()
  await rest()
  stop()
  dark(true)
  assert.equal(header(), palettes.themes.daylight.rail)
})
