import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import * as ReactNamespace from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'

import { AvatarPanel } from '../src/components/features/settings/AvatarPanel.js'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'

// The production Vite transform injects the JSX runtime. Node's lightweight
// tsx loader uses the classic transform for imported TSX modules.
;(globalThis as typeof globalThis & { React: typeof ReactNamespace }).React = ReactNamespace
await initializeLocalization()

const apiClient = {
  delete: async () => ({}), get: () => new Promise(() => {}), patch: async () => ({}), post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

const render = (providerType: string, avatarAttachmentId?: string): string => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  const session = {
    me: { auth: { providerType }, user: { avatarAttachmentId, displayName: 'Ada', id: 'user-1' } },
    token: 'token',
  } as unknown as AuthSessionContextValue
  try {
    return renderToStaticMarkup(createElement(I18nextProvider, { i18n },
      createElement(QueryClientProvider, { client },
        createElement(AuthSessionContext.Provider, { value: session },
          createElement(ApiClientProvider, { client: apiClient }, createElement(AvatarPanel))))))
  } finally {
    client.clear()
  }
}

test('an UnlikeOtherAI session is never told there is a photo to replace', () => {
  const markup = render('uoa')
  assert.match(markup, />Upload photo</)
  assert.doesNotMatch(markup, /Replace photo/)
})

test('a local account says Replace only once it has uploaded a photo', () => {
  assert.match(render('local'), />Upload photo</)
  assert.match(render('local', 'attachment-1'), />Replace photo</)
})
