import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import assert from 'node:assert/strict'
import test from 'node:test'

// W14: drafts are keyed per template — editing template A then opening "new
// workflow" must not hydrate A's nodes. A minimal localStorage stub keeps
// this a pure unit test (no browser).
// Every file in this package's suite shares one process, and the jsdom
// harnesses install and remove their own `window` around each mount, so the
// stub is installed per test rather than once at import time.
const store = new Map<string, string>()
const stubWindow = {
  localStorage: {
    getItem: (key: string) => store.get(key) ?? null,
    removeItem: (key: string) => {
      store.delete(key)
    },
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
  },
}
const withStub = (run: () => void) => () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: stubWindow, writable: true })
  try {
    activateTeamContent({ apiOrigin: 'https://api.test', userId: 'user', organizationId: 'org', teamId: 'A' })
    run()
  } finally {
    retireTeamContent()
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else delete (globalThis as { window?: unknown }).window
  }
}

const {
  clearWorkflowDraft,
  loadWorkflowDraft,
  storeWorkflowDraft,
  workflowDraftStorageKey,
} = await import('../src/lib/workflow-designer/draft-storage')

const draft = (workflowName: string) => ({
  connections: [],
  nodes: [],
  workflowName,
})

test('drafts are scoped per template id', withStub(() => {
  store.clear()

  storeWorkflowDraft(draft('Template A'), 'template-a')
  storeWorkflowDraft(draft('New workflow draft'), undefined)

  // "New workflow" sees only its own draft, not template A's.
  assert.equal(loadWorkflowDraft(undefined)?.workflowName, 'New workflow draft')
  assert.equal(loadWorkflowDraft('template-a')?.workflowName, 'Template A')
  // Another template sees nothing.
  assert.equal(loadWorkflowDraft('template-b'), null)

  clearWorkflowDraft('template-a')
  assert.equal(loadWorkflowDraft('template-a'), null)
  assert.equal(loadWorkflowDraft(undefined)?.workflowName, 'New workflow draft')
}))

test('the legacy global draft remains held and is never imported into an admitted team', withStub(() => {
  store.clear()
  store.set(
    'nessie.admin.workflow-designer.draft',
    JSON.stringify(draft('Legacy draft')),
  )

  assert.equal(loadWorkflowDraft('template-a'), null) // not leaked into a template
  assert.equal(loadWorkflowDraft(undefined), null)
  assert.equal(store.has('nessie.admin.workflow-designer.draft'), true)
  assert.equal(store.has(workflowDraftStorageKey(undefined)!), false)
}))

test('the same person can resume a different new workflow in each team', withStub(() => {
  store.clear()
  const identity = { apiOrigin: 'https://api.test', userId: 'user', organizationId: 'org' }
  storeWorkflowDraft(draft('Review orders'))
  activateTeamContent({ ...identity, teamId: 'B' })
  assert.equal(loadWorkflowDraft(), null)
  storeWorkflowDraft(draft('Prepare report'))
  activateTeamContent({ ...identity, teamId: 'A' })
  assert.equal(loadWorkflowDraft()?.workflowName, 'Review orders')
  clearWorkflowDraft()
  activateTeamContent({ ...identity, teamId: 'B' })
  assert.equal(loadWorkflowDraft()?.workflowName, 'Prepare report')
}))

test('blocked browser storage does not throw while opening or clearing a draft', withStub(() => {
  const previous = Object.getOwnPropertyDescriptor(stubWindow, 'localStorage')!
  Object.defineProperty(stubWindow, 'localStorage', { configurable: true, get() { throw new Error('Blocked') } })
  try {
    storeWorkflowDraft(draft('Offline'))
    assert.equal(loadWorkflowDraft(), null)
    clearWorkflowDraft()
  } finally {
    Object.defineProperty(stubWindow, 'localStorage', previous)
  }
}))
