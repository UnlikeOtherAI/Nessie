// Checks on the native Dev screens that need no app build:
//   1. the route matcher and the settings model, compiled from the production files and run;
//   2. the words every Dev screen names are in the catalogue.
// `ios-module/run.mjs` compiles the screens.
import { checkFleetExchange } from './fleet-round-trip.mjs'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const ios = fileURLToPath(new URL('../../modules/nessie-chat/ios/', import.meta.url))
const source = name => join(ios, name + '.swift')
const dir = mkdtempSync(join(tmpdir(), 'dev-native-'))
try {
  const executable = join(dir, 'dev')
  execFileSync('swiftc', ['-swift-version', '5', source('DevRoute'), source('DevSync'), source('DevSettings'), source('ChatPath'),
    source('ChatWire'), source('ChatAlertRoute'), source('Clients/ClientsRoute'), here('ModelStubs.swift'), here('main.swift'),
    '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })

  const fleet = join(dir, 'fleet')
  execFileSync('swiftc', ['-swift-version', '5', source('DevFleetExchange'), source('ChatWire'),
    here('FleetRoundTrip.swift'), '-o', fleet], { stdio: 'inherit' })
  await checkFleetExchange(fleet)

  const screens = readdirSync(ios, { recursive: true })
    .filter(name => /^(?:Dev\w*|T3\/T3[\w+]*)\.swift$/.test(name)).map(name => join(ios, name))

  // Every key a screen names is in the catalogue. A key built from a code the server
  // sends is checked by its prefix, since the code is not known until it arrives.
  const catalogue = Object.keys(JSON.parse(readFileSync(join(ios, 'Dev.xcstrings'), 'utf8')).strings)
  const has = name => catalogue.includes(name)
  const starts = prefix => catalogue.some(name => name.startsWith(prefix))
  for (const file of screens) {
    const text = readFileSync(file, 'utf8')
    const missing = [
      ...[...text.matchAll(/\bdevText\(\s*"([^"\\]+)"\s*[,)]/g)].filter(([, key]) => !has(key)),
      ...[...text.matchAll(/\bdevText\(\s*"([^"\\]+)"\s*\+/g)].filter(([, key]) => !starts(key)),
      ...[...text.matchAll(/\bdevCount\(\s*"([^"\\]+)"\s*,/g)].filter(([, key]) => !has(key + '_one') || !has(key + '_other')),
      ...[...text.matchAll(/\bdevCount\(\s*"([^"\\]+)"\s*\+/g)].filter(([, key]) => !starts(key)),
      ...[...text.matchAll(/\bdevWord\(\s*"([^"\\]+)"/g)].filter(([, key]) => !starts(key + '.')),
    ].map(([, key]) => key)
    if (missing.length) throw new Error(`${file}: not in Dev.xcstrings: ${missing.join(', ')}`)
  }
  console.log('native Dev: routes, settings, screens and strings check out')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
