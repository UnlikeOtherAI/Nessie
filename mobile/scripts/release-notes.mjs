// Each installed binary carries a snapshot from its own source revision. This
// runs before packaging, never in the app or the hosted document.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { publicReleaseNotes, readReleaseNotes } from '../../admin/scripts/release-notes.mjs'

const [, , platform, destination] = process.argv
if (!['ios', 'android'].includes(platform) || !destination) throw new Error('Expected ios|android and output file')
const source = fileURLToPath(new URL('../../admin/release-notes/', import.meta.url))
const notes = publicReleaseNotes(await readReleaseNotes(source), platform)
await mkdir(dirname(destination), { recursive: true })
await writeFile(destination, JSON.stringify(notes))
