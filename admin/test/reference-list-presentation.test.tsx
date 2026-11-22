import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { ReferenceListPresentation } from '../src/components/features/channels/ReferenceListPresentation.js'

test('opening an email on page two reads its detail, then returns to the same row', async () => {
  await initializeTestLocalization()
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://nessie.example.test', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.assign(globalThis, { React })
  const root = createRoot(document.getElementById('app')!)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: String(i), title: 'Email ' + (i + 1) }))
  const reads: string[] = []
  const api = { get: async (path: string) => {
    reads.push(path)
    return path.endsWith('?item=5') ? { ...rows[5], kind: 'email', agentId: 'agent', conversationId: 'conv',
      text: 'Detail for the sixth email' } : rows
  } } as unknown as ApiClient
  const settle = () => React.act(async () => { await new Promise(resolve => setTimeout(resolve, 25)) })
  const button = (text: string) => {
    const result = [...document.querySelectorAll('button')].find(el => el.textContent?.includes(text))
    assert.ok(result, text)
    return result
  }
  try {
    activateTeamContent({ apiOrigin: 'https://nessie.example.test', userId: 'reader', organizationId: 'org', teamId: 'team' })
    await React.act(async () => root.render(
      <MemoryRouter><QueryClientProvider client={client}><ApiClientProvider client={api}>
        <ReferenceListPresentation messageId="message" metadata={{ referenceList: { kind: 'email', schemaVersion: 1 } }} />
      </ApiClientProvider></QueryClientProvider></MemoryRouter>,
    ))
    await settle()
    assert.equal(document.querySelectorAll('li').length, 5)
    await React.act(async () => button('Next').click())
    const sixth = button('Email 6')
    sixth.focus()
    await React.act(async () => sixth.click())
    await settle()
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? '', /Detail for the sixth email/)
    assert.ok(reads.includes('/api/messages/message/reference-list?item=5'))
    const close = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')
    assert.ok(close)
    await React.act(async () => close.click())
    await settle()
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.equal(button('Email 6'), sixth)
    assert.equal(document.activeElement, sixth)
    assert.equal(document.querySelectorAll('li').length, 1)
  } finally {
    await React.act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  }
})
