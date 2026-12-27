// The rules of the native review pages that no screen is needed for: the lists and groups of findings, what
// is ticked, the repository somebody gives and what a start request carries. Compiled from the production
// files; the Android half is Kotlin's own.
//
// Run from the repository root:  node mobile/test/deep-test-native/run.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = fileURLToPath(new URL('../../modules/nessie-chat/ios/', import.meta.url))
const sources = ['ChatWire.swift', ...['ReviewTriage', 'RepositoryDraft', 'ReviewScope']
  .map(name => `Projects/Reviews/${name}.swift`)].map(name => join(ios, name))
const dir = mkdtempSync(join(tmpdir(), 'deep-test-native-'))
try {
  const executable = join(dir, 'reviews')
  execFileSync('swiftc', ['-swift-version', '5', '-o', executable, ...sources, here('main.swift')],
    { stdio: 'inherit' })
  execFileSync(executable, { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
