// Two checks on the native Dev screens that need no app build:
//   1. the route matcher and the settings model, compiled from the production files and run;
//   2. a type check of every Dev screen for the iOS simulator, against stand-ins for the
//      parts of the app the screens only draw with.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = fileURLToPath(new URL('../../modules/nessie-chat/ios/', import.meta.url))
const source = name => join(ios, name + '.swift')
const dir = mkdtempSync(join(tmpdir(), 'dev-native-'))
try {
  const executable = join(dir, 'dev')
  execFileSync('swiftc', ['-swift-version', '5', source('DevRoute'), source('DevSettings'), source('ChatPath'),
    source('ChatWire'), source('Clients/ClientsRoute'), here('ModelStubs.swift'), here('main.swift'),
    '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })

  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const screens = readdirSync(ios).filter(name => /^Dev\w*\.swift$/.test(name)).map(name => join(ios, name))
  execFileSync('xcrun', ['swiftc', '-swift-version', '5', '-typecheck', '-sdk', sdk,
    '-target', 'arm64-apple-ios17.0-simulator', ...screens,
    ...['ChatAPI', 'ChatWire', 'Catalogue.generated', 'ChatDrafts', 'ChatDraftStore', 'ChatSecretScan', 'ChatPath',
      'Clients/ClientsRoute'].map(source),
    here('../chat-api-renewal/PresentationStubs.swift'), here('TypecheckStubs.swift')], { stdio: 'inherit' })
  console.log('native Dev: routes, settings and screens check out')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
