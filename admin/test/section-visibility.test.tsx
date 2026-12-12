import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { makeMe } from '../e2e/live-entitlements/data'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { useSectionFeatures } from '../src/providers/useSectionFeatures'
import { matchSurface } from '../src/navigation/surfaces'

const checkNavigation = (
  me: ReturnType<typeof makeMe>, check: (nav: ReturnType<typeof useSectionFeatures>) => void,
) => {
  const Probe = () => {
    check(useSectionFeatures())
    return null
  }
  const session = { me } as AuthSessionContextValue
  renderToStaticMarkup(<AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={createApiClient({ baseUrl: '', token: null })}>
      <QueryClientProvider client={new QueryClient()}><Probe /></QueryClientProvider>
    </ApiClientProvider>
  </AuthSessionContext.Provider>)
}

test('every work team role sees Finance and Dev and can open their deep links with a saved section order', () => {
  for (const role of ['member', 'admin', 'owner', 'superuser']) {
    const me = makeMe(role === 'superuser' ? 'member' : role)
    me.user.superAdmin = role === 'superuser'
    me.user.preferences = { navigationSections: { [me.context.teamId!]: ['projects', 'channels'] } }
    checkNavigation(me, nav => {
      assert.deepEqual(nav.items.slice(0, 2).map(item => item.id), ['projects', 'channels'])
      for (const [section, path] of [['finance', '/finance/live'], ['dev', '/dev/failing-ci']] as const) {
        assert.deepEqual(nav.items.filter(item => item.id === section).map(item => item.to), ['/' + section], role)
        assert.equal(matchSurface(path)?.surface.section, section)
        assert.equal(nav.enabled(section), true, role)
      }
      assert.equal(nav.enabled('family-home'), false)
    })
  }
})

test('team policy keeps Channels and Docs and removes denied sections from the rail and deep links', () => {
  const me = makeMe('owner')
  me.context.allowedSections = ['dev', 'comms']
  checkNavigation(me, nav => {
    assert.deepEqual(nav.items.map(item => item.id), ['channels', 'comms', 'dev', 'knowledge'])
    assert.equal(nav.enabled(matchSurface('/finance/live/payroll')?.surface.section), false)
    assert.equal(nav.enabled(matchSurface('/dev')?.surface.section), true)
  })
})

test('a family team keeps its own menu and landing page', () => {
  const me = makeMe('member')
  me.context.teamInterface = 'family'
  checkNavigation(me, nav => {
    assert.equal(nav.enabled('family-home'), true)
    for (const section of ['finance', 'dev']) {
      assert.equal(nav.items.some(item => item.id === section), false)
      assert.equal(nav.enabled(section), false)
      assert.equal(nav.landingFor({ pathname: '/' + section }), '/family')
    }
  })
})
