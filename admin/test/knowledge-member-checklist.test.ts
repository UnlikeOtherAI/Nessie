import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemberChecklist } from '../src/components/features/knowledge/MemberChecklist.js'

;(globalThis as typeof globalThis & { React: typeof React }).React = React

const source = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('knowledge-space member selection uses one parameterized checklist for people and agents', () => {
  const createSpace = source('../src/components/features/knowledge/CreateSpaceDialog.tsx')
  const settings = source('../src/components/features/knowledge/SpaceSettingsDialog.tsx')
  const checklist = source('../src/components/features/knowledge/MemberChecklist.tsx')

  assert.match(createSpace, /<MemberChecklist/)
  assert.match(settings, /<MemberChecklist/g)
  assert.match(checklist, /Shared checkbox list for either human or agent KnowledgeSpaceMember rows/)
  assert.match(checklist, /<AgentVisibilityPill visibility=\{member\.agentVisibility\}/)
  assert.match(createSpace, /agentVisibility: agent\.visibility/)
  assert.match(settings, /agentVisibility: agent\.visibility/)
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/components/features/knowledge/AgentMemberChecklist.tsx', import.meta.url))),
    false,
  )
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/components/features/knowledge/UserMemberChecklist.tsx', import.meta.url))),
    false,
  )
})

test('people and agent directories distinguish loading, failed, empty and selected entries', () => {
  for (const directory of ['people', 'agents'] as const) {
    const render = (state: 'loading' | 'failed' | 'empty' | 'selected') => renderToStaticMarkup(
      React.createElement(MemberChecklist, {
        directory,
        members: state === 'selected' || state === 'failed' ? [{ id: 'a', label: 'Sam' }] : [],
        onChange: () => undefined,
        query: { isError: state === 'failed', isLoading: state === 'loading', refetch: () => undefined },
        selectedIds: ['a'],
      }),
    )
    const pending = render('loading')
    assert.ok(pending.includes(`aria-label="Loading ${directory}…"`))
    assert.match(pending, /aria-busy="true"/)
    const failed = render('failed')
    assert.ok(failed.includes(`Couldn’t load the list of ${directory}.`))
    assert.ok(failed.includes(`Reload ${directory}`))
    assert.doesNotMatch(pending + failed, /No (people|agents) available|Sam|type="checkbox"/)
    assert.ok(render('empty').includes(`No ${directory} available`))
    const selected = render('selected')
    assert.match(selected, /Sam/)
    assert.match(selected, /checked=""/)
    assert.doesNotMatch(selected, /Reload|No (people|agents) available/)
  }
})
