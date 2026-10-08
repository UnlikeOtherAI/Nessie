import assert from 'node:assert/strict'
import test from 'node:test'

import * as React from 'react'
import { createElement } from 'react'
import { JSDOM } from 'jsdom'
import { progressTodo } from './todo-progress-fixture.js'
import { renderToStaticMarkup } from 'react-dom/server'

import { TodoProgressCardView } from '../src/components/features/channels/TodoProgressCard.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

test('a denied todo card renders only a neutral placeholder', () => {
  const html = renderToStaticMarkup(createElement(TodoProgressCardView, {
    todoId: '00000000-0000-0000-0000-000000000001',
    todo: undefined,
    unavailable: true,
  }))
  assert.match(html, /To-do details are unavailable\./)
  assert.doesNotMatch(html, /step|checklist|secret/i)
})

const render = (todo: ReturnType<typeof progressTodo>) => new JSDOM(renderToStaticMarkup(
  createElement(TodoProgressCardView, { todo, todoId: todo.id, unavailable: false }),
)).window.document

test('only completed steps count as completed; failures and skips keep distinct marks', () => {
  const document = render(progressTodo(['completed', 'failed', 'skipped', 'pending', 'pending']))
  assert.equal(document.querySelector('.todo-card-summary')?.textContent, '1/5 steps completed')
  assert.equal(document.querySelectorAll('[aria-label="Failed"]').length, 1)
  assert.equal(document.querySelectorAll('[aria-label="Skipped"]').length, 1)
  assert.match(document.querySelector('.todo-card-count')?.textContent ?? '', /1 of 5/)
})

test('a pending blocker stays visible even beyond the folded untouched tail', () => {
  const document = render(progressTodo(undefined, 4))
  assert.equal(document.querySelector('.todo-card-summary')?.textContent, '1/5 steps completed')
  const note = document.querySelector('.todo-card-note')
  assert.equal(note?.textContent, 'Waiting for the room list from the hotel team.')
  assert.equal(note?.closest('details'), null)
  assert.equal(note?.closest('[data-status]')?.getAttribute('data-status'), 'pending')
  assert.equal(note?.closest('li')?.querySelector('.motion-safe\\:animate-spin'), null)
})

test('running steps use the shared accessible spinner and completed steps replace it with a tick', () => {
  const running = render(progressTodo(['completed', 'running', 'pending', 'pending', 'pending']))
  assert.equal(running.querySelectorAll('[aria-label="Running"] svg').length, 1)
  assert.ok(running.querySelector('[aria-label="Running"] svg')?.classList.contains('motion-safe:animate-spin'))
  assert.equal(running.querySelectorAll('[data-status="pending"] svg').length, 0)
  const completed = render(progressTodo(['completed', 'completed', 'pending', 'pending', 'pending']))
  assert.equal(completed.querySelectorAll('[aria-label="Running"]').length, 0)
  assert.equal(completed.querySelectorAll('[aria-label="Done"] svg').length, 2)
})
