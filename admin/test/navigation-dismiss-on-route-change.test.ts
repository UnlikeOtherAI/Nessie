import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createElement as h, useState } from 'react'
import { MemoryRouter, useNavigate } from 'react-router-dom'

import { installLoginRecoveryDom } from './support/login-recovery-dom.js'
import { useDismissOnRouteChange } from '../src/navigation/useDismissOnRouteChange.js'
import { resetScreenTitles, screenTitleFor, usePublishScreenTitle } from '../src/navigation/screen.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const mount = async (element: React.ReactElement) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true, url: 'http://localhost:5455/' })
  const restore = installLoginRecoveryDom(dom)
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => { root.render(element) })
  return {
    act,
    container,
    unmount: async () => { await act(async () => root.unmount()); restore() },
  }
}

test('a dialog opened over one screen closes when the route changes, and not before', async () => {
  const Probe = () => {
    const [open, setOpen] = useState(false)
    const navigate = useNavigate()
    useDismissOnRouteChange(() => setOpen(false))
    return h('div', null,
      h('button', { id: 'open', onClick: () => setOpen(true) }, 'open'),
      h('button', { id: 'go', onClick: () => void navigate('/alerts') }, 'go'),
      open ? h('p', { id: 'dialog' }, 'News') : null)
  }
  const view = await mount(h(MemoryRouter, { initialEntries: ['/channels'] }, h(Probe)))
  const click = async (id: string) => view.act(async () => {
    (view.container.querySelector(`#${id}`) as HTMLElement).click()
  })
  try {
    assert.equal(view.container.querySelector('#dialog'), null)
    await click('open')
    assert.ok(view.container.querySelector('#dialog'), 'opening leaves it open on the same route')
    await click('go')
    assert.equal(view.container.querySelector('#dialog'), null, 'navigating closes it')
  } finally {
    await view.unmount()
  }
})

test('a screen whose only face is a dialog publishes its title, and retires it on leaving', async () => {
  resetScreenTitles()
  const Page = ({ active }: { active: boolean }) => {
    usePublishScreenTitle('/news', 'News', active)
    return null
  }
  const view = await mount(h(Page, { active: false }))
  assert.equal(screenTitleFor('/news'), '', 'an inactive screen publishes nothing')
  await view.unmount()
  const shown = await mount(h(Page, { active: true }))
  assert.equal(screenTitleFor('/news'), 'News')
  await shown.unmount()
  assert.equal(screenTitleFor('/news'), '')
})

test('the account menu closes its dialogs on navigation and /news names itself on the wide layout', () => {
  const trigger = readSource('../src/layouts/admin-shell/UserMenuTrigger.tsx')
  assert.match(trigger, /useDismissOnRouteChange\(\(\) => \{\s*setNewsOpen\(false\)\s*setDebugOpen\(false\)\s*\}\)/)
  const page = readSource('../src/pages/NewsPage.tsx')
  assert.match(page, /usePublishScreenTitle\(location\.pathname, t\('newsTitle'\), layout === 'split'\)/)
})
