import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import csProjects from '../src/i18n/locales/cs/projects.json'
import deProjects from '../src/i18n/locales/de/projects.json'
import enGBProjects from '../src/i18n/locales/en-GB/projects.json'
import enUSProjects from '../src/i18n/locales/en-US/projects.json'
import esProjects from '../src/i18n/locales/es/projects.json'
import frProjects from '../src/i18n/locales/fr/projects.json'
import itProjects from '../src/i18n/locales/it/projects.json'
import {
  resolveTicketProjectId,
  writableTicketProjects,
} from '../src/facades/boards/ticket-destination.js'

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

test('writableTicketProjects excludes non-writable public projects and archived projects', () => {
  const filtered = writableTicketProjects([
    { id: 'p-readonly', viewerCanWrite: false, archivedAt: null },
    { id: 'p-archived', viewerCanWrite: true, archivedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'p-writable', viewerCanWrite: true, archivedAt: null },
    { id: 'p-legacy', archivedAt: null },
  ])
  assert.deepEqual(filtered.map((p) => p.id), ['p-writable', 'p-legacy'])
  // A stored read-only project is dropped in favour of the first writable one.
  assert.equal(resolveTicketProjectId({ boardId: null, projectId: 'p-readonly' }, filtered), 'p-writable')
  assert.equal(resolveTicketProjectId({ boardId: null, projectId: 'p-readonly' }, []), null)
})

test('TaskDestinationFields shows an inline notice when no writable projects exist, localized in all 7 locales', () => {
  const hook = read('facades/boards/ticket-destination-hooks.ts')
  const fields = read('components/features/projects/kanban/TaskDestinationFields.tsx')
  assert.match(hook, /writableTicketProjects\(projectsQuery\.data \?\? \[\]\)/)
  assert.match(fields, /projectsLoaded && projects\.length === 0/)
  assert.match(fields, /taskDialog\.noWritableDestination/)

  for (const [locale, bundle] of Object.entries({
    cs: csProjects,
    de: deProjects,
    'en-GB': enGBProjects,
    'en-US': enUSProjects,
    es: esProjects,
    fr: frProjects,
    it: itProjects,
  })) {
    const message = bundle.taskDialog.noWritableDestination
    assert.equal(typeof message, 'string', `${locale} must define taskDialog.noWritableDestination`)
    assert.ok(message.trim().length > 0, `${locale} taskDialog.noWritableDestination must not be empty`)
  }
})

test('ProjectPeopleSection hides Add/Remove controls on SSO-managed team projects while keeping guest invites', () => {
  const people = read('pages/project/settings/ProjectPeopleSection.tsx')
  assert.match(people, /const membershipManagedBySso = project\.membershipManagedBySso === true/)
  assert.match(people, /canRemove=\{canModify && !membershipManagedBySso\}/)
  assert.match(people, /canModify && !membershipManagedBySso && availableUsers\.length > 0/)
  assert.match(people, /projectSettings\.changeRefusal\.membershipManaged/)
  assert.match(people, /canInviteGuest/)
})
