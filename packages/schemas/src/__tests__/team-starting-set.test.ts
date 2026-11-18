import assert from 'node:assert/strict'
import test from 'node:test'

import {
  findTeamAdminProject,
  findTeamLists,
  findTeamMainChat,
  findTeamNotesSpace,
} from '../team-starting-set.js'

const at = (minute: number): string => new Date(Date.UTC(2026, 10, 17, 9, minute)).toISOString()

test('the main chat is the oldest live public room, whatever it is called', () => {
  const channels = [
    { id: 'c', type: 'standard' as const, visibility: 'public' as const, createdAt: at(3), label: 'family' },
    { id: 'a', type: 'standard' as const, visibility: 'private' as const, createdAt: at(0), label: 'general' },
    { id: 'b', type: 'standard' as const, visibility: 'public' as const, createdAt: at(1), label: 'renamed' },
    { id: 'd', type: 'dm' as const, visibility: 'private' as const, createdAt: at(0), label: 'Dad' },
    { id: 'e', type: 'standard' as const, visibility: 'public' as const, createdAt: at(0),
      archivedAt: at(2), label: 'general' },
    { id: 'f', type: 'standard' as const, visibility: 'public' as const, createdAt: at(0),
      systemChannelType: 'personal_assistant', label: 'pa' },
  ]
  assert.equal(findTeamMainChat(channels)?.id, 'b')
  assert.equal(findTeamMainChat([]), null)
})

test('rows written in the same millisecond still have one order', () => {
  const same = at(5)
  const channels = ['9', '1', '5'].map((id) => ({
    id, type: 'standard' as const, visibility: 'public' as const, createdAt: same,
  }))
  assert.equal(findTeamMainChat(channels)?.id, '1')
})

test('To do is the default board and Shopping the oldest other live board', () => {
  const boards = [
    { id: 'later', isDefault: false, createdAt: at(9), name: 'Shopping' },
    { id: 'todo', isDefault: true, createdAt: at(1), name: 'Úkoly' },
    { id: 'shop', isDefault: false, createdAt: at(2), name: 'Groceries' },
    { id: 'old', isDefault: false, createdAt: at(0), archivedAt: at(3), name: 'Shopping' },
  ]
  const lists = findTeamLists(boards)
  assert.equal(lists.toDo?.id, 'todo')
  assert.equal(lists.shopping?.id, 'shop')
  assert.deepEqual(findTeamLists([]), { shopping: null, toDo: null })
})

test('the admin-only project is the oldest protected project that is not the team\'s own', () => {
  const projects = [
    { id: 'home', visibility: 'protected' as const, createdAt: at(0) },
    { id: 'open', visibility: 'public' as const, createdAt: at(1) },
    { id: 'gone', visibility: 'protected' as const, createdAt: at(1), deletedAt: at(4) },
    { id: 'parents', visibility: 'protected' as const, createdAt: at(2) },
    { id: 'newer', visibility: 'protected' as const, createdAt: at(3) },
  ]
  assert.equal(findTeamAdminProject(projects, 'home')?.id, 'parents')
  assert.equal(findTeamAdminProject(projects.slice(0, 2), 'home'), null)
})

test('the notes space is the documents space of the team\'s own project', () => {
  const spaces = [
    { id: 'mine', projectId: 'home', createdAt: at(0), metadata: { personal: true } },
    { id: 'safe', projectId: 'parents', createdAt: at(0), metadata: { projectDocuments: true } },
    { id: 'notes', projectId: 'home', createdAt: at(1), metadata: { projectDocuments: true } },
    { id: 'plain', projectId: 'home', createdAt: at(0), metadata: null },
  ]
  assert.equal(findTeamNotesSpace(spaces, 'home')?.id, 'notes')
  assert.equal(findTeamNotesSpace(spaces, 'nowhere'), null)
})
