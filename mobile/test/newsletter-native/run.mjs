// Compiles the block tree and history of the native newsletter builder from the production files and runs them.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const source = name => here('../../modules/nessie-chat/ios/' + name + '.swift')
const dir = mkdtempSync(join(tmpdir(), 'newsletter-native-'))
try {
  const executable = join(dir, 'newsletter')
  execFileSync('swiftc', ['-swift-version', '5', source('ClientsNewsletterTree'), source('ChatWire'), here('main.swift'),
    '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
