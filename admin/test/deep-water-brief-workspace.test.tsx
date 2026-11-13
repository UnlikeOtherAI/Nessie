import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { BriefWorkspace } from '../src/components/features/deep-water/BriefWorkspace.js'
import { render } from './deep-water-render-fixture.js'
import { REQUESTER, researchBrief } from './deep-water-research-fixtures.js'

const pendingLaunch = {
  actionId: '80000000-0000-4000-8000-000000000003',
  error: null,
  kind: 'launch',
  since: '2026-09-23T09:05:00.000Z',
} as const

const workspace = (brief: ReturnType<typeof researchBrief>) => render(createElement(BriefWorkspace, {
  brief, meUserId: REQUESTER, onStartAgain: null, shownIn: 'its_conversation',
}))

test('a persisted pending launch blocks edits and another start despite stale draft permissions', () => {
  const doc = workspace(researchBrief({ pendingAction: pendingLaunch }))
  assert.equal(doc.querySelector('textarea'), null)
  assert.equal(doc.querySelector('[data-testid="research-brief-pillars"] input'), null)
  assert.equal(doc.querySelector('[data-setting="chapterDepth"] select'), null)
  assert.ok([...doc.querySelectorAll('[data-testid="research-brief-questions"] button')]
    .every((button) => button.hasAttribute('disabled')))
  const start = [...doc.querySelectorAll('button')].find((button) => button.textContent === 'Starting…')
  assert.ok(start)
  assert.equal(start.hasAttribute('disabled'), true)
})

test('a refused launch restores the reply and settings controls', () => {
  const doc = workspace(researchBrief({
    pendingAction: { ...pendingLaunch, error: { code: 'unavailable', message: 'Try again in a moment.' } },
  }))
  assert.ok(doc.querySelector('textarea'))
  assert.ok(doc.querySelector('[data-testid="research-brief-pillars"] input'))
  assert.ok(doc.querySelector('[data-setting="chapterDepth"] select'))
  assert.equal([...doc.querySelectorAll('button')].some((button) => button.textContent === 'Starting…'), false)
})
