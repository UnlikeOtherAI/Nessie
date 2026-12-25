// Host check of which files play in the iOS app, and of voice notes moved from Ogg to Core Audio. Needs swiftc.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const media = here('../../modules/nessie-chat/ios/Media/')
const work = mkdtempSync(join(tmpdir(), 'media-files-'))
const swiftc = args => execFileSync('swiftc', ['-swift-version', '5', '-I', work, ...args], { stdio: 'inherit' })
try {
  // The one type these files take from the design system, so the check needs no simulator.
  swiftc(['-emit-module', '-emit-library', '-static', '-parse-as-library', '-module-name', 'NessieUI',
    '-emit-module-path', join(work, 'NessieUI.swiftmodule'), here('NessieUIStandIn.swift'),
    '-o', join(work, 'libNessieUI.a')])
  const executable = join(work, 'media')
  swiftc([join(media, 'OggOpus.swift'), join(media, 'MediaKind.swift'), here('main.swift'),
    '-L', work, '-lNessieUI', '-o', executable])
  execFileSync(executable, { stdio: 'inherit' })
} finally {
  rmSync(work, { recursive: true, force: true })
}
