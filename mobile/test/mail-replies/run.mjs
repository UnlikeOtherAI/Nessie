// Compiles the rules of who an email's reply goes to from the production file and runs them.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'mail-replies-'))
try {
  const executable = join(dir, 'replies')
  execFileSync('swiftc', ['-swift-version', '5', here('../../modules/nessie-chat/ios/mail/MailAddresses.swift'),
    here('main.swift'), '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
