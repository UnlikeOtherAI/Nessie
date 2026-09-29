import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'

import {
  projectDocumentsMenuFor,
  publishProjectDocumentsMenu,
  resetProjectDocumentsMenus,
  retireProjectDocumentsMenu,
  type ProjectDocumentsMenu,
} from '../src/components/features/knowledge/finder/project-documents-menu'

// A project's Docs tab publishes its documents for the Projects menu while it
// is in Tree view; the menu reads them by project.

const menu = (label: string): ProjectDocumentsMenu => ({
  children: { items: [{ id: label, kind: 'note', text: label, tone: 'quiet' }], status: 'ready' },
  holdsSelection: false,
  isPageExpanded: () => false,
  togglePage: () => {},
})

beforeEach(() => resetProjectDocumentsMenus())

test('what a Docs tab publishes is read by its project, and by no other', () => {
  const tab = {}
  const published = menu('delivery')
  publishProjectDocumentsMenu('delivery', tab, published)

  assert.equal(projectDocumentsMenuFor('delivery'), published)
  assert.equal(projectDocumentsMenuFor('website'), undefined)
  assert.equal(projectDocumentsMenuFor(undefined), undefined)

  retireProjectDocumentsMenu('delivery', tab)
  assert.equal(projectDocumentsMenuFor('delivery'), undefined)
})

test('only the tab that owns an entry retires it, so an arriving tab keeps what it published', () => {
  const leaving = {}
  const arriving = {}
  publishProjectDocumentsMenu('delivery', leaving, menu('old'))
  const current = menu('new')
  publishProjectDocumentsMenu('delivery', arriving, current)

  retireProjectDocumentsMenu('delivery', leaving)
  assert.equal(projectDocumentsMenuFor('delivery'), current)
  retireProjectDocumentsMenu('delivery', arriving)
  assert.equal(projectDocumentsMenuFor('delivery'), undefined)
})
