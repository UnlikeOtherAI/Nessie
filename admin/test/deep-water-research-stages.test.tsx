import assert from 'node:assert/strict'
import test from 'node:test'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { ResearchStages, type ResearchStage } from '../src/components/features/deep-water/ResearchStages.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const render = (stages: ResearchStage[]) => new JSDOM(renderToStaticMarkup(createElement(ResearchStages, { stages })))
  .window.document

test('independent active stages do not complete an earlier pending stage', () => {
  const doc = render([
    { id: 'setup', label: 'Setup', state: 'pending', stateLabel: 'Not started' },
    { id: 'search', label: 'Search', state: 'pending', stateLabel: 'Not started' },
    { id: 'research', label: 'Research', state: 'active', stateLabel: 'In progress' },
    { id: 'summary', label: 'Compile summary', state: 'active', stateLabel: 'In progress' },
    { id: 'final_report', label: 'Compile final report', state: 'completed', stateLabel: 'Completed' },
  ])
  assert.equal(doc.querySelectorAll('[aria-current="step"]').length, 2)
  assert.equal(doc.querySelectorAll('[data-icon="loader"]').length, 2)
  assert.equal(doc.querySelectorAll('[data-icon="check"]').length, 1)
  assert.equal(doc.querySelector('[data-stage="setup"]')?.getAttribute('data-state'), 'pending')
  assert.equal(doc.querySelector('[data-stage="search"]')?.getAttribute('data-state'), 'pending')
  assert.match(doc.querySelector('[data-stage="summary"]')?.textContent ?? '', /In progress/)
})

test('saved summary action remains present beside a failed final stage without a spinner', () => {
  const doc = render([
    { id: 'summary', label: 'Compile summary', state: 'completed', stateLabel: 'Completed',
      action: createElement('a', { href: '/knowledge-base?pageId=summary' }, 'Open summary') },
    { id: 'final_report', label: 'Compile final report', state: 'failed', stateLabel: 'Stopped' },
  ])
  assert.equal(doc.querySelector('a')?.getAttribute('href'), '/knowledge-base?pageId=summary')
  assert.equal(doc.querySelectorAll('[data-icon="loader"]').length, 0)
  assert.equal(doc.querySelectorAll('[data-icon="circleAlert"]').length, 1)
})

test('the shared stage list renders exactly the requested stages', () => {
  const doc = render(['Setup', 'Search', 'Research', 'Compile summary'].map((label) => ({
    id: label, label, state: 'completed', stateLabel: 'Completed',
  })))
  assert.equal(doc.querySelectorAll('li').length, 4)
  assert.doesNotMatch(doc.body.textContent ?? '', /final report/)
})


test('Setup can be active before any source acquisition starts', () => {
  const doc = render([
    { id: 'setup', label: 'Setup', state: 'active', stateLabel: 'In progress' },
    { id: 'search', label: 'Search', state: 'pending', stateLabel: 'Not started' },
    { id: 'research', label: 'Research', state: 'pending', stateLabel: 'Not started' },
    { id: 'summary', label: 'Compile summary', state: 'pending', stateLabel: 'Not started' },
    { id: 'final_report', label: 'Compile final report', state: 'pending', stateLabel: 'Not started' },
  ])
  assert.deepEqual([...doc.querySelectorAll('li')].map((row) => row.getAttribute('data-stage')),
    ['setup', 'search', 'research', 'summary', 'final_report'])
  assert.equal(doc.querySelectorAll('[data-icon="loader"]').length, 1)
  assert.equal(doc.querySelectorAll('[data-icon="check"]').length, 0)
  assert.equal(doc.querySelector('[aria-current="step"]')?.getAttribute('data-stage'), 'setup')
})
