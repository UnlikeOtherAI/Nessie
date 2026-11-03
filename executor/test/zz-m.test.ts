import test from 'node:test'
import './zz-sim-scratch.test.js'
import { createMatrix } from './support/folder-sync-sim/matrix-world.js'
;(globalThis as { simLog?: (m: string) => void }).simLog = (m) => console.log(m)
test('x', async () => {
  const w = await createMatrix()
  const page = w.server.actor.create({ spaceId: w.space.id, parentPageId: null, kind: 'file', title: 'deck.bin', content: 'base' })
  await w.start()
  w.server.actor.edit(page.id, 'theirs')
  await w.pc.write('Projects/deck.bin', 'mine')
  console.log('--- conflict'); await w.pc.settle(); await w.pc.settle()
  const [row] = w.pc.openRows()
  await w.pc.write('Projects/deck.bin', 'mine 2')
  console.log('--- diverge'); await w.pc.settle()
  { const { readFileSync, readdirSync } = await import('node:fs'); const d = w.pc.replica.stateDir + '/folder-sync/'; console.log(readFileSync(d + 'journal.ndjson', 'utf8').split('
').filter((l) => l.includes('deck.bin"') && l.includes('entry')).slice(-1)[0]?.slice(0, 900)) }
  await w.pc.command({ command: 'resolve', clientConflictId: row!.clientConflictId, resolution: 'keep_nessie' })
  console.log('--- resolve'); await w.pc.settle(); await w.pc.settle()
  console.log(w.server.text(page))
  await w.cleanup()
})
