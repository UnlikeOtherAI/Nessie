import assert from 'node:assert/strict'
import test from 'node:test'

import type { SecurityProject } from '../src/components/features/deep-test/deep-test-model'
import { projects as exampleProjects, USERS, VIEWER } from '../src/components/features/deep-test/example/example-data'
import { previewPeople } from '../src/components/features/deep-test/preview/preview-people'

const verified = { at: '2026-12-18T09:00:00.000Z', name: 'Sam Reader', state: 'verified' } as const
const made: SecurityProject = { ...exampleProjects[0]!, id: 'preview-abc', name: 'Ledger core' }
const exampleNames = exampleProjects.map((project) => project.name)

test('with no security project, nobody is listed', () => {
  assert.deepEqual(previewPeople({ identity: verified, projects: [] }, 'Sam Reader'), [])
})

test('the reader is in the project they made, under their own name and check, and no colleague is', () => {
  assert.deepEqual(previewPeople({ identity: verified, projects: [made] }, 'Sam Reader'), [
    { id: VIEWER.id, name: 'Sam Reader', projects: ['Ledger core'], state: 'verified', verifiedAt: verified.at },
  ])
})

test('a made project named like an example one brings no example colleague with it', () => {
  const twin: SecurityProject = { ...made, name: exampleNames[0]! }
  const people = previewPeople({ identity: verified, projects: [twin] }, 'Sam Reader')
  assert.deepEqual(people.map((person) => person.id), [VIEWER.id])
})

test('colleagues selected for a new project appear with their own identity status', () => {
  const tom = USERS[3]!
  const people = previewPeople({
    identity: verified, invitedUserIdsByProject: { [made.id]: [tom.id] }, projects: [made],
  }, 'Sam Reader')
  assert.equal(people.length, 2)
  assert.deepEqual(people[1], { id: tom.id, name: tom.displayName, projects: [made.name], state: 'invited' })
})

test('with the example projects, colleagues keep theirs and the reader is in every project', () => {
  const people = previewPeople({ identity: verified, projects: [...exampleProjects, made] }, 'Sam Reader')
  assert.equal(people.length, 5)
  assert.deepEqual(people[0]!.projects, [...exampleNames, 'Ledger core'])
  for (const colleague of people.slice(1)) {
    assert.ok(colleague.projects.length > 0, `${colleague.name} is in a project`)
    assert.ok(colleague.projects.every((name) => exampleNames.includes(name)), `${colleague.name} is in example projects only`)
  }
})

test('a reader who is not verified is in the one project they were added to', () => {
  const [reader] = previewPeople({ identity: { state: 'none' }, projects: exampleProjects }, 'Sam Reader')
  assert.deepEqual(reader, { id: VIEWER.id, name: 'Sam Reader', projects: [exampleNames[0]], state: 'invited' })
})
