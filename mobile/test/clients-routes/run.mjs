import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ios = new URL('../../modules/nessie-chat/ios/', import.meta.url)
const route = fileURLToPath(new URL('Clients/ClientsRoute.swift', ios))
const text = readFileSync(route, 'utf8')
const screenTypes = [...new Set(text.match(/\bClients\w+Screen(?=\.isNative)/g))]
const dir = mkdtempSync(join(tmpdir(), 'clients-routes-'))
try {
  // Section readiness belongs to the installed app. The parser only needs the screen type names.
  const screens = join(dir, 'Screens.swift')
  writeFileSync(screens, screenTypes.map(name => `enum ${name} { static let isNative = false }`).join('\n'))
  const executable = join(dir, 'routes')
  execFileSync('swiftc', [route, screens, fileURLToPath(new URL('ChatPath.swift', ios)),
    fileURLToPath(new URL('main.swift', import.meta.url)), '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
