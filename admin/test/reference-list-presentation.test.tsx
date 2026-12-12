import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { environmentManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'
import { initializeTestLocalization } from './support/localization-assertions.js'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context.js'
import { refreshReferenceLists } from '../src/facades/channels/reference-list-realtime.js'
import { ReferenceListPresentation } from '../src/components/features/channels/ReferenceListPresentation.js'

const cases = {
  close: 'opening an email on page two reads its detail, then returns to the same row',
  share: 'a share deletion hides the open document and removes only its row on page two',
  space: 'a space access change refreshes its open document and list',
  mailbox: 'a change to the mailbox agent refreshes its open email and list',
  reconnect: 'reconnect rechecks an open email and its list after access changed offline',
  upstream: 'an upstream CRM revocation is caught while the detail stays open without polling the feed',
} as const
for (const mode of Object.keys(cases) as (keyof typeof cases)[]) test(cases[mode], async t => {
  await initializeTestLocalization()
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://nessie.example.test', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.assign(globalThis, { React })
  const root = createRoot(document.getElementById('app')!)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const previousServer = environmentManager.isServer()
  if (mode === 'upstream') {
    t.mock.timers.enable({ apis: ['setInterval'] })
    environmentManager.setIsServer(() => false)
  }
  const kind = mode === 'share' || mode === 'space' ? 'documents' : mode === 'upstream' ? 'crm' : 'email'
  const spaceId = randomUUID()
  const agentId = randomUUID()
  const scope = kind === 'documents' ? { spaceId } : kind === 'email' ? { agentId } : {}
  const rows = Array.from({ length: 7 }, (_, i) => ({ id: randomUUID(), title: 'Result ' + (i + 1), ...scope }))
  const sixthRow = rows[5]!
  let revoked = false
  const reads: string[] = []
  const api = { get: async (path: string) => {
    reads.push(path)
    if (!path.includes('?item=')) return rows.filter(row => !revoked || row !== sixthRow)
    assert.ok(path.endsWith('?item=' + sixthRow.id))
    if (revoked) throw new ApiClientError('Unavailable', 'NOT_FOUND', 404)
    return { ...sixthRow, kind, conversationId: 'conv', text: 'Private contents',
      fields: [{ label: 'Notes', value: 'Private contents' }] }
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
        <ReferenceListPresentation messageId="message" metadata={{ referenceList: { kind, schemaVersion: 1 } }} />
      </ApiClientProvider></QueryClientProvider></MemoryRouter>,
    ))
    await settle()
    assert.equal(document.querySelectorAll('li').length, 5)
    await React.act(async () => button('Next').click())
    const sixth = button('Result 6')
    sixth.focus()
    await React.act(async () => sixth.click())
    await settle()
    assert.match(document.querySelector('[role="dialog"]')?.textContent ?? '', /Private contents/)
    assert.ok(reads.includes('/api/v1/messaging/messages/message/reference-list?item=' + sixthRow.id))
    const { generation } = readTeamContentContext()
    const changePage = (id: string) => refreshReferenceLists(client, generation, {
      type: 'event', event: 'directory.updated', ts: new Date().toISOString(), data: { kind: 'knowledge-page', id, spaceId },
    })
    if (mode !== 'close') {
      const before = reads.length
      await React.act(async () => changePage(randomUUID()))
      assert.equal(reads.length, before, 'another page in the same space triggers no reference reads')
      if (mode === 'upstream') {
        await React.act(async () => t.mock.timers.tick(30_000))
        await settle()
        assert.deepEqual(reads.slice(before), ['/api/v1/messaging/messages/message/reference-list?item=' + sixthRow.id])
      }
      revoked = true
      await React.act(async () => {
        if (mode === 'share') await changePage(sixthRow.id)
        else if (mode === 'space' || mode === 'mailbox') await refreshReferenceLists(client, generation, {
          type: 'event', event: 'directory.updated', ts: new Date().toISOString(),
          data: mode === 'space' ? { kind: 'knowledge-space', id: spaceId } : { kind: 'agent', id: agentId },
        })
        else if (mode === 'reconnect') await refreshReferenceLists(client, generation)
        else t.mock.timers.tick(30_000)
      })
      await settle()
      assert.ok(document.querySelector('[role="dialog"]'), 'the dialog remains open')
      assert.doesNotMatch(document.body.textContent ?? '', /Private contents|Result 6/)
      assert.match(document.body.textContent ?? '', /Result 7/)
      assert.equal(document.querySelector('header span')?.textContent, '6')
    }
    const close = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-label="Close"]')
    assert.ok(close)
    await React.act(async () => close.click())
    await settle()
    assert.equal(document.querySelector('[role="dialog"]'), null)
    assert.equal(document.querySelectorAll('li').length, revoked ? 1 : 2)
    if (revoked) assert.ok(button('Result 7'))
    else {
      assert.equal(button('Result 6'), sixth)
      assert.equal(document.activeElement, sixth)
    }
  } finally {
    await React.act(async () => root.unmount())
    client.clear()
    if (mode === 'upstream') environmentManager.setIsServer(() => previousServer)
    retireTeamContent()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  }
})
