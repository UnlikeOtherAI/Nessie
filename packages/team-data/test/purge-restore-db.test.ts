import assert from 'node:assert/strict'
import { setTimeout } from 'node:timers/promises'

import { createTable, deleteTable, emptyTableBin, getTable, restoreTable } from '../src/index.js'
import { purgeExpired } from '../src/history/purge.js'
import { dbTest, fakeViewer, tablesFixture } from './tables-fixture.js'

// Hold a real restore after it took the catalog lock, then observe the other
// transaction waiting for that lock in this fixture's database.
for (const purge of ['empty', 'expired'] as const) dbTest(`${purge} preserves a table restored during the purge`, async t => {
  const f = await tablesFixture(t)
  const viewer = fakeViewer(f.base, { reads: [f.anchor.id] })
  const { table } = await createTable(f.deps, viewer, { name: 'Invoices', projectId: f.anchor.id })
  await deleteTable(f.deps, viewer, table.id)
  let release!: () => void
  let entered!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const started = new Promise<void>(resolve => { entered = resolve })
  const restored = restoreTable(f.deps, { ...viewer, readsProject: async id => {
    entered()
    await gate
    return viewer.readsProject(id)
  } }, table.id)
  await started
  const emptied = purge === 'empty' ? emptyTableBin(f.deps, viewer)
    : f.connections.withTeamDatabase(f.team.id, 'write', session => purgeExpired(session, new Date('2027-03-01')))
  try {
    for (let tries = 0; ; tries++) {
      const waiting = await f.connections.withTeamDatabase(f.team.id, 'read', async ({ client }) =>
        (await client.query(`SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
          AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`)).rowCount)
      if (waiting) break
      assert.ok(tries < 100, 'the purge waits for the restore')
      await setTimeout(20)
    }
  } finally {
    release()
    await Promise.all([restored, emptied])
  }
  assert.equal((await getTable(f.deps, viewer, table.id)).table.id, table.id)
})
