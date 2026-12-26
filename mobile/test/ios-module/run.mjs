// Compiles every Swift file of the app's own modules for the iOS simulator against the real NessieUI
// and NessieFamilyUI, without prebuilding the app. It compiles rather than type-checks: a missing
// `return` or a path through an initialiser that sets nothing is only found after type-checking.
// ExpoModulesCore, WebRTC and the A2UI card are stand-ins; linking, resources and those three still
// need the app build.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const modules = here('../../modules/')
const swiftIn = dir => readdirSync(dir, { recursive: true })
  .filter(name => name.endsWith('.swift')).map(name => join(dir, name))
const dir = mkdtempSync(join(tmpdir(), 'ios-module-'))
try {
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  // The objects land in the temporary folder and go with it.
  const swiftc = args => execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-c', '-Onone', '-j2',
    '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator', '-I', dir, ...args], { stdio: 'inherit', cwd: dir })
  const emit = (name, files) => swiftc(['-emit-module', '-parse-as-library', '-module-name', name,
    '-emit-module-path', join(dir, name + '.swiftmodule'), ...files])

  emit('NessieUI', swiftIn(here('../../../packages/mobile-ui/ios/Sources/NessieUI/')))
  emit('NessieFamilyUI', swiftIn(here('../../../packages/family-ui/ios/Sources/NessieFamilyUI/')))
  emit('ExpoModulesCore', [here('ExpoStandIn.swift')])
  emit('WebRTC', [here('WebRtcStandIn.swift')])
  emit('NessieVoiceCall', swiftIn(join(modules, 'nessie-voice-call/ios/')))
  const session = join(modules, 'nessie-session/ios/')
  if (existsSync(session)) emit('NessieSession', swiftIn(session))

  // Live progress is two programs: the module inside the app, and the widget extension beside it.
  const live = join(modules, 'nessie-live-progress')
  emit('NessieLiveProgress', swiftIn(join(live, 'ios')))
  const widget = JSON.parse(readFileSync(join(live, 'widget-ios/sources.json'), 'utf8')).map(file => join(live, file))
  swiftc(['-parse-as-library', '-application-extension', '-module-name', 'NessieLiveProgressWidget', ...widget])

  const chat = swiftIn(join(modules, 'nessie-chat/ios/')).filter(file => !file.endsWith('/BasicChatSurface.swift'))
  // Two small batches at a time keep this under 4 GB, so a Mac somebody works on can run it. Every batch
  // reports, so one run names all errors.
  swiftc(['-parse-as-library', '-module-name', 'NessieChat', '-enable-batch-mode',
    '-driver-batch-size-limit', '40', '-continue-building-after-errors', ...chat, here('AgentSurfaceStandIn.swift')])
  console.log(`iOS modules: ${chat.length} files of the chat module compile`)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
