import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ApiClientError } from '@nessie/client-core'
import { TASK_HIERARCHY_ERROR_CODES } from '@nessie/schemas'

import {
  TASK_HIERARCHY_ERROR_KEYS,
  taskHierarchyRefusal,
} from '../src/components/features/projects/kanban/task-hierarchy-errors'
import {
  collapsedEpicsKey,
  readCollapsedEpics,
  useCollapsedEpics,
  writeCollapsedEpics,
} from '../src/components/features/projects/kanban/useCollapsedEpics'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

/**
 * The List view's folds are a per-device convenience: a store that throws —
 * a private window, blocked site data, a store that is simply not there —
 * must leave the list working, with every epic open and nothing remembered.
 * And every refusal the epic rules can send is worded in every language,
 * never shown as its code.
 */

class MemoryStorage implements Storage {
  readonly values = new Map<string, string>()
  get length(): number { return this.values.size }
  clear(): void { this.values.clear() }
  getItem(key: string): string | null { return this.values.get(key) ?? null }
  key(index: number): string | null { return [...this.values.keys()][index] ?? null }
  removeItem(key: string): void { this.values.delete(key) }
  setItem(key: string, value: string): void { this.values.set(key, value) }
}

const throwingStorage = (): Storage => {
  const refuse = () => { throw new DOMException('The operation is insecure.', 'SecurityError') }
  return { length: 0, clear: refuse, getItem: refuse, key: refuse, removeItem: refuse, setItem: refuse }
}

const withStorage = (descriptor: PropertyDescriptor, run: () => void) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...descriptor })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

/** What the hook hands a first render, as markup. */
const FoldsProbe = ({ boardId }: { boardId: string }) => {
  const { collapsed } = useCollapsedEpics(boardId, null)
  return <output>{[...collapsed].sort().join(',') || 'none'}</output>
}

test('the folds are remembered per board on this device, and a foreign value reads as none', () => {
  const storage = new MemoryStorage()
  withStorage({ value: storage }, () => {
    assert.equal(collapsedEpicsKey('b-1'), 'nessie.board.b-1.collapsed-epics')
    writeCollapsedEpics('b-1', new Set(['e-2', 'e-1']))
    assert.equal(storage.getItem('nessie.board.b-1.collapsed-epics'), '["e-1","e-2"]')
    assert.deepEqual([...readCollapsedEpics('b-1')], ['e-1', 'e-2'])
    assert.deepEqual([...readCollapsedEpics('b-2')], [], 'another board is another memory')
    assert.equal(renderToStaticMarkup(<FoldsProbe boardId="b-1" />), '<output>e-1,e-2</output>')

    storage.setItem(collapsedEpicsKey('b-3'), JSON.stringify({ e: true }))
    assert.deepEqual([...readCollapsedEpics('b-3')], [])
    storage.setItem(collapsedEpicsKey('b-4'), JSON.stringify(['e-1', 7, null]))
    assert.deepEqual([...readCollapsedEpics('b-4')], ['e-1'])
    storage.setItem(collapsedEpicsKey('b-5'), '{not json')
    assert.deepEqual([...readCollapsedEpics('b-5')], [])
  })
})

test('a store that throws, or is not there at all, leaves every epic open and the list working', () => {
  for (const descriptor of [
    { value: throwingStorage() },
    { get: () => { throw new DOMException('Access is denied.', 'SecurityError') } },
    { value: undefined },
  ] satisfies PropertyDescriptor[]) {
    withStorage(descriptor, () => {
      assert.deepEqual([...readCollapsedEpics('b-1')], [])
      assert.doesNotThrow(() => writeCollapsedEpics('b-1', new Set(['e-1'])))
      assert.equal(renderToStaticMarkup(<FoldsProbe boardId="b-1" />), '<output>none</output>')
    })
  }
})

const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']

const projects = (locale: string) => JSON.parse(readFileSync(
  new URL(`../src/i18n/locales/${locale}/projects.json`, import.meta.url),
  'utf8',
)) as { taskHierarchy?: Record<string, string> }

test('every hierarchy refusal has its sentence in every language, a counted one in its plural forms', () => {
  assert.deepEqual(Object.keys(TASK_HIERARCHY_ERROR_KEYS).sort(), [...TASK_HIERARCHY_ERROR_CODES].sort())
  const keys = [...Object.values(TASK_HIERARCHY_ERROR_KEYS), 'taskHierarchy.epicHasChildrenMoving']
  for (const locale of LOCALES) {
    const sentences = projects(locale).taskHierarchy ?? {}
    for (const key of keys) {
      const leaf = key.replace('taskHierarchy.', '')
      assert.ok(sentences[leaf], `${locale} words ${key}`)
      if (leaf.startsWith('epicHasChildren')) {
        assert.ok(sentences[`${leaf}_one`] && sentences[`${leaf}_other`], `${locale} counts ${key}`)
        assert.match(sentences[`${leaf}_other`] ?? '', /\{\{count\}\}/)
      }
    }
  }
})

test('a refusal is worded beside the field the server names, and anything else is left alone', () => {
  const t = ((key: string, options?: { count?: number }) => `${key}:${options?.count ?? ''}`) as never
  const refusal = (code: string, details: unknown) => new ApiClientError(code, code, 409, details)
  assert.deepEqual(
    taskHierarchyRefusal(refusal('EPIC_HAS_CHILDREN', { field: 'typeId', count: 3 }), t),
    { field: 'typeId', message: 'taskHierarchy.epicHasChildren:3' },
  )
  assert.deepEqual(
    taskHierarchyRefusal(refusal('EPIC_HAS_CHILDREN', { field: 'columnId', count: 2 }), t),
    { field: 'columnId', message: 'taskHierarchy.epicHasChildrenMoving:2' },
  )
  assert.deepEqual(
    taskHierarchyRefusal(refusal('PARENT_NOT_EPIC', { field: 'somewhere' }), t),
    { field: null, message: 'taskHierarchy.parentNotEpic:0' },
    'a field the dialog does not draw is nobody\'s',
  )
  assert.equal(taskHierarchyRefusal(refusal('TYPE_NOT_ON_BOARD', { typeId: 'x' }), t), null)
  assert.equal(taskHierarchyRefusal(new Error('network'), t), null)
})
