// Draws generated avatars with the app's own reader and looks at the pixels. Needs swiftc, no simulator.
//   node mobile/test/avatar-vector/run.mjs
// generated.tsv holds one avatar of every style, made by UOA's generator (API/src/utils/avatar-svg.styles.ts).
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = here('../../modules/nessie-chat/ios')
const library = name => here('../../../packages/mobile-ui/ios/Sources/NessieUI/Vector/' + name)
const work = mkdtempSync(join(tmpdir(), 'avatar-vector-'))
try {
  const check = join(work, 'avatar-vector')
  execFileSync('swiftc', ['-swift-version', '5', join(ios, 'AvatarVector.swift'), library('VectorPath.swift'),
    here('main.swift'), '-o', check], { stdio: 'inherit' })
  execFileSync(check, [here('generated.tsv')], { stdio: 'inherit' })
} finally {
  rmSync(work, { recursive: true, force: true })
}
