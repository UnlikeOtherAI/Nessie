import test from 'node:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { applyRecord, parseIndex, parseJournal } from '../src/folder-sync/index-store.js'
import { LocalScanner } from '../src/folder-sync/local-scan.js'
import { reconcile } from '../src/folder-sync/reconciler.js'
import { ReconcileContext } from '../src/folder-sync/reconcile-context.js'

test('debug', async () => {
  const tmp = process.env.DIR!
  const state = join(tmp, 'state', readdirSync(join(tmp, 'state'))[0]!, 'folder-sync')
  let index = parseIndex(readFileSync(join(state, 'index.json'), 'utf8'))
  for (const r of parseJournal(readFileSync(join(state, 'journal.ndjson'), 'utf8'))) index = applyRecord(index, r)
  const teamDir = join(tmp, 'home', 'Documents', 'Nessie', 'UnlikeOtherAI')
  const scanner = new LocalScanner()
  const now = Date.now() + 1e9
  await scanner.scan(teamDir, index.entries, null, now - 10000)
  const scan = await scanner.scan(teamDir, index.entries, null, now)
  const input = { now, passId: 'p', computerLabel: 'X', utcOffsetMinutes: 0, maxUploadBytes: 1e12, entries: index.entries,
    local: { rootPresent: true, teamFolderPresent: true, scope: null, items: scan.items }, remote: index.manifest,
    knownConflictIds: new Set(index.knownConflictIds), mergeBases: new Set<string>(), heldDecision: null }
  console.log(scan.items.map((i) => [i.relPath, i.fileId, i.contentHash?.slice(7,13)]))
  console.log(index.entries.map((e) => [e.relPath, e.kind, e.state, e.local?.fileId, e.local?.contentHash?.slice(7,13), e.base.contentHash?.slice(7,13)]))
  console.log(JSON.stringify(reconcile(input).actions.map((a) => [a.type, (a as {relPath?: string}).relPath])))
  const ctx = new ReconcileContext(input)
  console.log(ctx.parentFor('Projects/docs'))
})
import { LocalIndex, classifyLocal, classifyRemote } from '../src/folder-sync/reconcile-classify.js'
test('debug2', async () => {
  const tmp = process.env.DIR!
  const state = join(tmp, 'state', readdirSync(join(tmp, 'state'))[0]!, 'folder-sync')
  let index = parseIndex(readFileSync(join(state, 'index.json'), 'utf8'))
  for (const r of parseJournal(readFileSync(join(state, 'journal.ndjson'), 'utf8'))) index = applyRecord(index, r)
  const teamDir = join(tmp, 'home', 'Documents', 'Nessie', 'UnlikeOtherAI')
  const scanner = new LocalScanner(); const now = Date.now() + 1e9
  await scanner.scan(teamDir, index.entries, null, now - 10000)
  const scan = await scanner.scan(teamDir, index.entries, null, now)
  const li = new LocalIndex({ rootPresent: true, teamFolderPresent: true, scope: null, items: scan.items })
  const T = index.entries.find((e) => e.state === 'waiting')!
  console.log(T.pageId, T.spaceId, index.manifest.spaces.map((s) => s.id), T.detail)
  console.log(classifyLocal(T, li, now, () => true))
  console.log(classifyRemote(T, index.manifest.pages.find((p) => p.id === T.pageId) ?? null, null, index.manifest))
})
