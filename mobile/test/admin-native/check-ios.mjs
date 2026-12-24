// Check the production Admin UI with the real mobile design system, independent of Expo.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = here('../../modules/nessie-chat/ios/')
const ui = here('../../../packages/mobile-ui/ios/Sources/NessieUI/')
const dir = mkdtempSync(join(tmpdir(), 'admin-native-'))
try {
  const run = args => execFileSync('xcrun', ['swiftc', '-swift-version', '5', ...args], { stdio: 'inherit' })
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const simulator = ['-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator']
  const components = readdirSync(ui, { recursive: true }).filter(file => file.endsWith('.swift'))
  run([...simulator, '-emit-module', '-module-name', 'NessieUI', '-emit-module-path', join(dir, 'NessieUI.swiftmodule'),
    ...components.map(file => join(ui, file))])
  const files = ['ChatAPI', 'ChatAPI+ReadCache', 'ChatReadCache', 'NativeDeltaCodec',
    'ChatWire', 'Catalogue.generated', 'ChatDrafts', 'ChatDraftStore', 'ChatSecretScan',
    'ChatPath', 'Clients/ClientsRoute', 'NativeAdminPage', 'AdminMailBody', 'AdminTemplateUpload', 'AdminBrowserSetup',
    'AdminPushUpload', 'AdminFilePicker', 'AdminNewsImage', 'AdminKeyReveal', 'AdminWorkflowCanvas']
  run([...simulator, '-typecheck', '-I', dir, ...files.map(name => join(ios, name + '.swift')),
    here('../chat-api-renewal/PresentationStubs.swift'), here('Shell.swift')])
  console.log('SwiftUI Admin controls and session checked against NessieUI')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
