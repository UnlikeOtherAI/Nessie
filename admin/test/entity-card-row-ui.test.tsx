import assert from 'node:assert/strict'
import test from 'node:test'

import type { EntitySearchHit } from '@nessie/schemas'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { EntityCardRow } from '../src/components/features/search/EntityCardRow.js'
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from '../src/providers/auth-session-context.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const session = {
  me: null,
  sessionState: 'authenticated',
  startupSettled: true,
  token: 'test-token',
} as unknown as AuthSessionContextValue

const renderRow = (hit: EntitySearchHit, query: string): string =>
  renderToStaticMarkup(
    createElement(
      AuthSessionContext.Provider,
      { value: session },
      createElement(EntityCardRow, { hit, query }),
    ),
  )

test('EntityCardRow suppresses the duplicate snippet line when passage equals title and renders monogram when app has no icon', () => {
  const html = renderRow({
    card: {
      context: 'Analytics connector',
      destination: '/admin/apps/google-analytics',
      ref: { id: 'app-1', kind: 'app' },
      state: null,
      title: 'Google Analytics',
      updatedAt: null,
      visual: { iconUrl: null, type: 'app' },
    },
    exact: false,
    passage: { field: 'name', label: null, text: 'Google Analytics' },
  }, 'Google')

  assert.match(html, /Analytics connector/)
  assert.doesNotMatch(html, /text-\[color:var\(--tx2\)\]/)
  assert.doesNotMatch(html, /<img\b/)
  assert.match(html, /data-interface-identity="GA"/)
})

test('EntityCardRow keeps the snippet line when passage differs from title', () => {
  const html = renderRow({
    card: {
      context: null,
      destination: '/admin/people',
      ref: { id: 'person-1', kind: 'person' },
      state: null,
      title: 'QA Supervised Member',
      updatedAt: null,
      visual: null,
    },
    exact: false,
    passage: { field: 'email', label: null, text: 'sales@salesnerd.live' },
  }, 'sales')

  assert.match(html, /QA Supervised Member/)
  assert.match(html, /salesnerd\.live/)
  assert.match(html, /text-\[color:var\(--tx2\)\]/)
})
