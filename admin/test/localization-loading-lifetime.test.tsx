import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { catalogLoaders } from '../src/i18n/catalogs'
import i18n, { initializeLocalization } from '../src/i18n/i18n'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { LocalizationProvider, useLocalization } from '../src/providers/LocalizationProvider'

for (const departure of ['logout', 'account-switch', 'unmount'] as const) {
  test(`a held catalog cannot repaint or persist after ${departure}`, async () => {
    await initializeLocalization()
    await i18n.changeLanguage('en-GB')
    const dom = new JSDOM('<html><body><div id="root"></div></body></html>', { url: 'http://localhost:5975' })
    const nativeMessages: string[] = []
    Object.assign(dom.window, {
      ReactNativeWebView: { postMessage: (message: string) => nativeMessages.push(message) },
    })
    const previous = new Map<string, PropertyDescriptor | undefined>()
    for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
      IS_REACT_ACT_ENVIRONMENT: true })) {
      previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
    }
    const original = catalogLoaders.cs
    let release!: () => void
    let loading!: () => void
    const started = new Promise<void>((resolve) => { loading = resolve })
    const held = new Promise<void>((resolve) => { release = resolve })
    catalogLoaders.cs = async () => { loading(); await held; return original() }
    const persisted: string[] = []
    let setLanguage!: ReturnType<typeof useLocalization>['setLanguage']
    const Probe = () => {
      const locale = useLocalization()
      setLanguage = locale.setLanguage
      return h('span', null, locale.language)
    }
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } },
    })
    const api = {
      patch: async () => { persisted.push('local'); throw new Error('Unexpected preference write') },
    } as unknown as ApiClient
    const account = (id: string): AuthSessionContextValue => ({
      me: { auth: { providerType: 'uoa' }, user: { id, preferences: { language: 'en-GB' } } },
      setUoaLocale: async (locale: string) => { persisted.push(locale) },
    }) as AuthSessionContextValue
    const root = createRoot(dom.window.document.getElementById('root')!)
    const render = (session: AuthSessionContextValue) => root.render(h(QueryClientProvider, { client },
      h(AuthSessionContext.Provider, { value: session }, h(ApiClientProvider, { client: api },
        h(LocalizationProvider, null, h(Probe))))))
    const identity = { apiOrigin: 'http://localhost:5974', organizationId: 'org', teamId: 'team', userId: 'first' }
    activateTeamContent(identity)
    let unmounted = false
    try {
      await act(async () => { render(account('first')) })
      const beforeNative = nativeMessages.length
      await act(async () => { setLanguage('cs'); await started })
      await act(async () => {
        if (departure === 'unmount') { root.unmount(); unmounted = true }
        else {
          retireTeamContent()
          if (departure === 'account-switch') activateTeamContent({ ...identity, userId: 'second' })
          render(departure === 'logout' ? { ...account('first'), me: null } : account('second'))
        }
      })
      await act(async () => { release(); await held; await new Promise((resolve) => setTimeout(resolve, 0)) })
      assert.equal(i18n.language, 'en-GB')
      assert.equal(dom.window.localStorage.getItem('nessie.language'), null)
      assert.deepEqual(persisted, [])
      assert.equal(nativeMessages.length, beforeNative)
      assert.ok(!dom.window.document.cookie.includes('nessie.pending_locale=cs'))
    } finally {
      release()
      catalogLoaders.cs = original
      if (!unmounted) await act(async () => { root.unmount() })
      client.clear()
      retireTeamContent()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else Reflect.deleteProperty(globalThis, key)
      }
      dom.window.close()
    }
  })
}
