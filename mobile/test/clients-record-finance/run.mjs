import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ios = new URL('../../modules/nessie-chat/ios/', import.meta.url)
const page = readFileSync(new URL('ClientsRecordFinance.swift', ios), 'utf8')
// Keep both UI sinks behind the same executable decision. Single action entry also cancels polling.
assert.match(page, /try await handoff\.lease\.revalidate\(handoff\.client, permissions: handoff\.permissions\)\s+try handoff\.lease\.check\(\)\s+guard visible else \{ return \}\s+navigate\(handoff\.path\)/)
assert.equal([...page.matchAll(/\bnavigate\(/g)].length, 1)
const publication = page.slice(page.indexOf('try await read.revalidate(resolved'))
assert.ok(page.includes('try await read.summary(') && page.indexOf('try await read.summary(') < page.indexOf('try await read.revalidate(resolved'))
assert.match(publication, /try read\.check\(\)\s+guard visible else \{ return \}/)
for (const sink of ['client = resolved', 'destinations = links', 'summary = result']) {
  assert.ok(publication.includes(sink) && page.indexOf(sink) === page.lastIndexOf(sink))
}
assert.match(page, /onDisappear \{ visible = false; handoff = nil; reset\(\) \}/)
if (!process.argv.includes('--source-only')) {
  const dir = mkdtempSync(join(tmpdir(), 'client-finance-race-'))
  try {
    const wire = join(dir, 'ChatWire.swift')
    const executable = join(dir, process.platform === 'win32' ? 'regression.exe' : 'regression')
    writeFileSync(wire, '#if canImport(FoundationNetworking)\nimport FoundationNetworking\n#endif\n'
      + readFileSync(new URL('ChatWire.swift', ios), 'utf8'))
    execFileSync('swiftc', ['-parse-as-library', '-swift-version', '5', wire,
      ...['Access', 'Summary', 'Schedule'].map(name => fileURLToPath(new URL('ClientsRecordFinance' + name + '.swift', ios))),
      fileURLToPath(new URL('main.swift', import.meta.url)),
      '-o', executable], { stdio: 'inherit' })
    execFileSync(executable, [], { stdio: 'inherit' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
console.log('Verified Finance publication and navigation call sites')
