import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canExtractVirtualArchive, finderMenuTargetFor,
} from '../src/components/features/knowledge/finder/finder-menu-target'
import type { FinderVirtualRow } from '../src/components/features/knowledge/finder/FinderVirtualColumn'

const file: FinderVirtualRow = {
  id: 'file', title: 'Photos.zip', kind: 'file', status: 'draft', indexing: { state: 'not_applicable' },
  home: { spaceId: 'owner', spaceName: 'My Documents', projectId: 'project', projectName: null,
    rootKind: 'personal', ownerAgentId: null, parentPath: [] },
}

test('a direct grant never points into the owner’s private home or allows extraction there', () => {
  for (const access of ['view', 'edit'] as const) {
    const row = { ...file, access }
    const target = finderMenuTargetFor({ kind: 'virtual', row })
    assert.ok(target?.kind === 'page' && target.virtual)
    assert.equal(target.page.hasVisibleFolder, false)
    assert.equal(target.page.access, access)
    assert.equal(target.page.status, 'draft')
    assert.equal(canExtractVirtualArchive(row, true), false)
  }
})

test('a visible parent and a top-level Latest item keep a path back to the folder', () => {
  const nested = { ...file, access: 'view' as const,
    home: { ...file.home, parentPath: [{ id: 'accessible', title: 'Accessible' }] } }
  for (const row of [file, nested]) {
    const target = finderMenuTargetFor({ kind: 'virtual', row })
    assert.ok(target?.kind === 'page' && target.page.hasVisibleFolder)
  }
  assert.equal(canExtractVirtualArchive(nested, true), false)
  assert.equal(canExtractVirtualArchive(file, false), false)
})
