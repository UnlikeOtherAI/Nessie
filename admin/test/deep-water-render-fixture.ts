import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { I18nextProvider } from 'react-i18next'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { AuthSessionProvider } from '../src/providers/AuthSessionProvider.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

/** Real research surfaces over a bounded transport, with the same session, query and locale providers. */
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5455/' })

const apiClient = {
  delete: async () => ({}),
  get: async () => null,
  patch: async () => ({}),
  post: async () => ({}),
  put: async () => ({}),
} as unknown as ApiClient

export const render = (element: ReactElement): Document => {
  // The session provider reads the stored token in a state initialiser.
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: dom.window.localStorage,
    writable: true,
  })
  try {
    const html = renderToStaticMarkup(
      createElement(
        I18nextProvider,
        { i18n },
        createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(
          AuthSessionProvider,
          null,
          createElement(
            ApiClientProvider,
            { client: apiClient },
            createElement(MemoryRouter, { initialEntries: ['/channels/c'] }, element),
          ),
        ),
        ),
      ),
    )
    return new JSDOM(`<body>${html}</body>`).window.document
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

export const texts = (doc: Document, selector: string): string[] =>
  [...doc.querySelectorAll(selector)].map((node) => node.textContent?.trim() ?? '')

