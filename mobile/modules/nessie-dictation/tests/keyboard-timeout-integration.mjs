import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const scratch = mkdtempSync(path.join(tmpdir(), 'nessie-keyboard-timeout-'))
const run = (command, args, env = process.env) => {
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' })
  if (result.status !== 0) throw result.error ?? new Error(`${command} failed: ${result.status}`)
}
try {
  const binary = path.join(scratch, 'native-timeout')
  const events = path.join(scratch, 'events.json')
  run('swiftc', ['modules/nessie-dictation/ios/KeyboardHandoff.swift',
    'modules/nessie-dictation/ios/DictationSegmenter.swift',
    'modules/nessie-dictation/ios/KeyboardAudioOwner.swift',
    'modules/nessie-dictation/tests/KeyboardAudioOwnerTests.swift', '-o', binary])
  run(binary, [events])
  run(process.execPath, ['--import', 'tsx', '--test', 'src/lib/dictation-recognition.test.ts'],
    { ...process.env, DICTATION_NATIVE_EVENTS: events })
} finally { rmSync(scratch, { recursive: true, force: true }) }
