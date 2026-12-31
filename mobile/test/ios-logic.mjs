// Runs every Swift check that needs only Xcode: no install, no simulator, no app build.
// One failure does not hide the next. Run from anywhere: node mobile/test/ios-logic.mjs
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const CHECKS = [
  ['node', 'mobile/test/avatar-vector/run.mjs'],
  ['node', 'mobile/test/calendar-native/run.mjs'],
  ['node', 'mobile/test/clients-record-finance/run.mjs'],
  ['node', 'mobile/test/clients-routes/run.mjs'],
  ['node', 'mobile/test/dashboard-arrange/run.mjs'],
  ['node', 'mobile/test/deep-test-native/run.mjs'],
  ['node', 'mobile/test/dev-monitor/run.mjs'],
  ['node', 'mobile/test/dev-native/run.mjs'],
  ['node', 'mobile/test/docs-native/run.mjs'],
  ['node', 'mobile/test/finance-native/run.mjs'],
  ['node', 'mobile/test/mail-replies/run.mjs'],
  ['node', 'mobile/test/media-files/run.mjs'],
  ['node', 'mobile/test/newsletter-native/run.mjs'],
  ['node', 'mobile/test/projects-native/run.mjs'],
  ['node', 'mobile/test/voice-openai/run.mjs'],
  // The schema half needs the installed workspace, so it runs in the portable mobile check.
  ['node', 'mobile/test/tables-native/run.mjs', '--no-fixtures'],
  ['python3', 'mobile/test/chat-composer/run.py'],
  ['python3', 'mobile/test/native-approval/run.py'],
  ['python3', 'mobile/test/native-chat/run.py'],
  ['python3', 'mobile/test/native-delta/run.py'],
]

const failed = []
for (const [tool, script, ...args] of CHECKS) {
  console.log(`\n== ${script}`)
  const { status } = spawnSync(tool, [script, ...args], { cwd: root, stdio: 'inherit' })
  if (status !== 0) failed.push(script)
}
if (failed.length) {
  console.error(`\nfailed: ${failed.join(', ')}`)
  process.exit(1)
}
console.log(`\n${CHECKS.length} Swift checks pass`)
