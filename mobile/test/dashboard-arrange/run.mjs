// Where widgets sit on the dashboard grid, compiled from the production file. The Android half is
// DashboardPlacesTest.kt, which the app build runs.
//
// Run from the repository root:  node mobile/test/dashboard-arrange/run.mjs
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const source = here('../../modules/nessie-chat/ios/Dashboards/DashboardPlaces.swift')
const dir = mkdtempSync(join(tmpdir(), 'dashboard-arrange-'))
try {
  const executable = join(dir, 'places')
  execFileSync('swiftc', ['-swift-version', '5', '-o', executable, source, here('main.swift')], { stdio: 'inherit' })
  execFileSync(executable, { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
