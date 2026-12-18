import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveExecutorSharedAccess } from '../src/executor-shared-access.js'

// A Nessie Computer shared with everyone is shared with the team's members
// (docs/standards/project-guests.md). A guest has the ones shared with their projects.
test('a guest of the team uses a computer shared with their project, not one shared with everyone', async () => {
  const access = (input: { everyone: boolean; guest: boolean; project: boolean }) => resolveExecutorSharedAccess({
    executorTeamAccess: { findUnique: async () => ({
      everyone: input.everyone,
      team: { id: 'team', externalOrgId: null, externalTeamId: null,
        guestSetups: input.guest ? [{ userId: 'person' }] : [] },
      executor: { projectAccess: input.project
        ? [{ projectId: 'project', project: { members: [{ userId: 'person' }] } }] : [] },
    }) },
    teamMember: { findUnique: async () => ({ role: 'member' }) },
  } as never, 'computer', 'person')

  assert.deepEqual(await access({ everyone: true, guest: false, project: false }), { admin: false, use: true })
  assert.deepEqual(await access({ everyone: true, guest: true, project: false }), { admin: false, use: false })
  assert.deepEqual(await access({ everyone: true, guest: true, project: true }), { admin: false, use: true })
})
