import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ios = new URL('../../modules/nessie-chat/ios/', import.meta.url)
const route = fileURLToPath(new URL('Clients/ClientsRoute.swift', ios))
const dir = mkdtempSync(join(tmpdir(), 'clients-routes-'))
try {
  const executable = join(dir, 'routes')
  execFileSync('swiftc', [route, fileURLToPath(new URL('ChatPath.swift', ios)),
    fileURLToPath(new URL('ChatWire.swift', ios)),
    fileURLToPath(new URL('ClientsContactSearch.swift', ios)),
    fileURLToPath(new URL('ClientsRecordsAddress.swift', ios)),
    fileURLToPath(new URL('ClientsRecordsContacts.swift', ios)),
    fileURLToPath(new URL('main.swift', import.meta.url)), '-o', executable], { stdio: 'inherit' })
  execFileSync(executable, [], { stdio: 'inherit' })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
