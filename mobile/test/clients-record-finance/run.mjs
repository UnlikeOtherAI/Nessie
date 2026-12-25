import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ios = new URL('../../modules/nessie-chat/ios/', import.meta.url)
const page = readFileSync(new URL('ClientsRecordFinance.swift', ios), 'utf8')
// Keep both UI sinks behind the same executable decision. Single action entry also cancels polling.
assert.match(page, /try await handoff\.lease\.revalidate\(handoff\.client, permissions: handoff\.permissions\)\s+try handoff\.lease\.check\(\)\s+guard visible else \{ return \}\s+navigate\(handoff\.path\)/)
// The one other way on is the team's Finance itself, which names no record.
assert.equal([...page.matchAll(/\bnavigate\((?!"\/finance"\))/g)].length, 1)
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
    const wire = fileURLToPath(new URL('ChatWire.swift', ios))
    const executable = join(dir, process.platform === 'win32' ? 'regression.exe' : 'regression')
    execFileSync('swiftc', ['-parse-as-library', '-swift-version', '5', wire,
      fileURLToPath(new URL('Finance/FinanceDecimal.swift', ios)),
      ...['Access', 'Summary', 'Schedule'].map(name => fileURLToPath(new URL('ClientsRecordFinance' + name + '.swift', ios))),
      fileURLToPath(new URL('main.swift', import.meta.url)),
      '-o', executable], { stdio: 'inherit' })
    execFileSync(executable, [], { stdio: 'inherit' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
console.log('Verified Finance publication and navigation call sites')
