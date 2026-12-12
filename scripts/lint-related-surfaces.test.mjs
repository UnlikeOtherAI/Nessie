import assert from 'node:assert/strict'
import test from 'node:test'

import {
  FACADE_DIRECTORY, PANEL, PILL, PLACEMENTS, SERVER_READERS, readSources, relatedSurfaceProblems,
} from './lint-related-surfaces.mjs'

// Each rule is shown to fail on a plausible copy, so the gate cannot pass by checking nothing.

const base = () => new Map(readSources())
const edited = (file, change) => {
  const files = base()
  const next = change(files.get(file) ?? '')
  files.set(file, next)
  return relatedSurfaceProblems(files)
}

test('the tree as it is has no copy', () => {
  assert.deepEqual(relatedSurfaceProblems(base()), [])
})

test('the deleted panel coming back fails', () => {
  const files = base()
  files.set('admin/src/components/features/knowledge/backlinks/BacklinksPanel.tsx', 'export const BacklinksPanel = () => null')
  assert.match(relatedSurfaceProblems(files).join('\n'), /BacklinksPanel is back|BacklinksPanel/)
})

test('a placement that stops rendering RelatedPanel fails', () => {
  for (const placement of PLACEMENTS) {
    const problems = edited(placement, (text) => text.replace(/<RelatedPanel\b[\s\S]*?\/>/, ''))
    assert.ok(problems.some((problem) => problem.includes(placement)), placement)
  }
})

test('a placement that passes anything but the thing and its groups fails', () => {
  for (const placement of PLACEMENTS) {
    const problems = edited(placement, (text) => text.replace('<RelatedPanel', '<RelatedPanel renderCard={() => null} projectId={1}'))
    assert.ok(problems.some((problem) => problem.includes('renderCard') && problem.includes(placement)), placement)
  }
})

test('a placement that draws a pill itself fails', () => {
  for (const placement of PLACEMENTS) {
    const problems = edited(placement, (text) => `${text}\nconst Mine = () => <EntityPill />`)
    assert.ok(problems.some((problem) => problem.includes('EntityPill') && problem.includes(placement)), placement)
  }
})

test('the panel formatting a destination or reading a parent itself fails', () => {
  assert.ok(edited(PANEL, (text) => `${text}\nbuildEntityPath('ticket', { id, projectId })`).some((p) => p.includes('formats')))
  assert.ok(edited(PANEL, (text) => `import { useProject } from '../../facades/projects/hooks'\n${text}`)
    .some((p) => p.includes('looks up a parent')))
  assert.ok(edited(PILL, (text) => `${text}\nbuildNessieResourcePath('ticket', id)`).some((p) => p.includes('formats')))
})

test('a second caller of /api/v1/messaging/related, a second route for the same link and the retired hook fail', () => {
  const files = base()
  files.set('admin/src/components/features/other/Copy.tsx', "const read = () => client.get('/api/v1/messaging/related?kind=ticket')")
  assert.ok(relatedSurfaceProblems(files).some((problem) => problem.includes('calls /api/v1/messaging/related')))
  const route = base()
  route.set('api/src/routes/second.ts', "app.get('/api/v1/knowledge/pages/:pageId/tickets', async () => [])")
  assert.ok(relatedSurfaceProblems(route).some((problem) => problem.includes('second route')))
  const hook = base()
  hook.set('admin/src/components/features/other/Hook.tsx', 'const tickets = useDocumentLinkedTickets(pageId)')
  assert.ok(relatedSurfaceProblems(hook).some((problem) => problem.includes('retired hook')))
  assert.ok(FACADE_DIRECTORY.endsWith('related/'))
})

test('the server readers building a card themselves fails', () => {
  assert.ok(edited(SERVER_READERS, (text) => `${text}\nconst card = { ref: { kind: 'ticket', id }, title }`)
    .some((problem) => problem.includes('builds a card itself')))
  assert.ok(edited(SERVER_READERS, (text) => `${text}\nbuildEntityPath('ticket', target)`)
    .some((problem) => problem.includes('builds a card itself')))
})
