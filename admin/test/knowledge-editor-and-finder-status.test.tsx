import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { initializeLocalization } from '../src/i18n/i18n.js'
import csFinder from '../src/i18n/locales/cs/knowledgeFinder.json'
import deFinder from '../src/i18n/locales/de/knowledgeFinder.json'
import enGBFinder from '../src/i18n/locales/en-GB/knowledgeFinder.json'
import enUSFinder from '../src/i18n/locales/en-US/knowledgeFinder.json'
import esFinder from '../src/i18n/locales/es/knowledgeFinder.json'
import frFinder from '../src/i18n/locales/fr/knowledgeFinder.json'
import itFinder from '../src/i18n/locales/it/knowledgeFinder.json'
import { FinderScopeReadState } from '../src/components/features/knowledge/finder/FinderScopeReadState'
import { FinderStatusBar } from '../src/components/features/knowledge/finder/FinderStatusBar'
import {
  emptyFinderSelection,
  finderSelectionReducer,
  type FinderSelection,
  type FinderSelectionEvent,
} from '../src/components/features/knowledge/finder/finder-selection'
import { useFinderRootNavigation } from '../src/components/features/knowledge/finder/useFinderRootNavigation'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

await initializeLocalization()

test('FinderStatusBar uses natural copy when more items exist and every locale preserves {{items}}', () => {
  const html = renderToStaticMarkup(h(FinderStatusBar, {
    itemCount: 50,
    more: true,
    selectedCount: 0,
    showStorage: false,
  }))
  assert.match(html, /Showing first 50 items/)
  assert.doesNotMatch(html, /of more/)
  assert.doesNotMatch(html, /selected/)

  for (const [locale, bundle] of Object.entries({
    cs: csFinder,
    de: deFinder,
    'en-GB': enGBFinder,
    'en-US': enUSFinder,
    es: esFinder,
    fr: frFinder,
    it: itFinder,
  })) {
    assert.ok(bundle.statusShowingMore.includes('{{items}}'), `${locale} statusShowingMore must keep {{items}}`)
    assert.doesNotMatch(bundle.statusShowingMore, /of more/i, `${locale} must not say "of more"`)
  }
})

test('only a temporary folder failure offers Retry, and a pending read stays a loading state', () => {
  const query = { isError: true, isLoading: false, refetch: () => {} }
  const outage = renderToStaticMarkup(h(FinderScopeReadState, { query }))
  assert.match(outage, /Retry/)
  assert.doesNotMatch(outage, /no longer available/)
  const refused = renderToStaticMarkup(h(FinderScopeReadState, { query, unavailable: true }))
  assert.match(refused, /This folder is no longer available/)
  assert.doesNotMatch(refused, /Retry/)
  const pending = renderToStaticMarkup(h(FinderScopeReadState, {
    query: { ...query, isError: false, isLoading: true },
  }))
  assert.match(pending, /Loading documents/)
  assert.doesNotMatch(pending, /Retry|no longer available/)
})

test('navigating from Shared with me to Latest clears stale row selection', async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const restore = installLoginRecoveryDom(dom)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)

  let selection: FinderSelection = {
    anchorId: 'doc-shared-1',
    columnKey: 'virtual:shared-with-me',
    ids: ['doc-shared-1'],
  }
  const dispatch = (event: FinderSelectionEvent) => {
    selection = finderSelectionReducer(selection, event)
  }

  let openRootRow!: ReturnType<typeof useFinderRootNavigation>['openRootRow']
  const Harness = () => {
    const nav = useFinderRootNavigation({
      dispatch,
      knowledge: {
        selectedRoot: { kind: 'shared-with-me' },
        selectAgentSpace: () => {},
        selectProductView: () => {},
        selectSpace: () => {},
        selectVirtual: () => {},
      },
      navigate: () => {},
      orgScope: true,
      search: '',
    })
    openRootRow = nav.openRootRow
    return null
  }

  try {
    const entry = { initialEntries: ['/knowledge-base/shared-with-me'] }
    await act(async () => root.render(h(MemoryRouter, entry, h(Harness))))
    openRootRow({ id: 'virtual:latest', kind: 'latest' })
    assert.deepEqual(selection, emptyFinderSelection('virtual:latest'))

    selection = { anchorId: 'doc-latest-1', columnKey: 'virtual:latest', ids: ['doc-latest-1'] }
    openRootRow({ count: 1, id: 'virtual:shared', kind: 'shared-with-me' })
    assert.deepEqual(selection, emptyFinderSelection('virtual:shared-with-me'))
  } finally {
    await act(async () => root.unmount())
    restore()
    dom.window.close()
  }
})
