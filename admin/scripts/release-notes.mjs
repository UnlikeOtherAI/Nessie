import { createHash } from 'node:crypto'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const hash = (text) => createHash('sha256').update(text).digest('hex')
const newest = (a, b) => a.id === b.id ? 0 : a.id < b.id ? 1 : -1
export const NOTE_PATH = /^([0-9]{4})[/]([0-9]{2})[/]([0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]+(?:-[a-z0-9]+)*)[.]json$/

export const validateReleaseNote = (note, path) => {
  const match = NOTE_PATH.exec(path)
  const date = match?.[3].slice(0, 10)
  if (!match || date.slice(0, 4) !== match[1] || date.slice(5, 7) !== match[2]
    || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Use YYYY/MM/YYYY-MM-DD-description.json')
  if (note?.schema !== 1 || Object.keys(note).some((key) => !['schema', 'audience', 'title', 'changes', 'pullRequest'].includes(key))
    || note.audience !== undefined && !['system', 'ios', 'android', 'internal'].includes(note.audience)
    || typeof note.title !== 'string' || !note.title.trim() || note.title.length > 160
    || !Array.isArray(note.changes) || !note.changes.length || note.changes.length > 40
    || note.changes.some((line) => typeof line !== 'string' || !line.trim() || line.length > 2000)
    || note.pullRequest !== undefined && (!Number.isSafeInteger(note.pullRequest) || note.pullRequest < 1)
    || Buffer.byteLength(JSON.stringify(note)) > 32_768) {
    throw new Error('Expected schema: 1, audience system/ios/android/internal, an English title and changes; optional pullRequest is a positive integer (32 KiB maximum)')
  }
  // Unclassified history predates editorial review. It is never public by default.
  return { ...note, id: match[3], date, audience: note.audience ?? 'internal' }
}

export const readReleaseNotes = async (directory) => {
  const notes = []
  const visit = async (prefix = '') => {
    for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
      const path = prefix + entry.name
      if (entry.isDirectory()) await visit(path + '/')
      else if (entry.isFile() && entry.name.endsWith('.json')) {
        notes.push(validateReleaseNote(JSON.parse(await readFile(join(directory, path), 'utf8')), path))
      } else throw new Error('Unexpected release note file: ' + path)
    }
  }
  await visit()
  return notes.sort(newest)
}

export const publicReleaseNotes = (notes, platform = 'system') => {
  if (!['system', 'ios', 'android'].includes(platform)) throw new Error('Unknown public release platform')
  return notes.filter(({ audience }) => audience === 'system' || audience === platform)
}

/** Source entries stay independent; immutable objects and monthly indexes are deduplicated. */
export const compileReleaseNotes = (notes) => {
  const objects = new Map()
  const months = new Map()
  const add = (value) => {
    const bytes = JSON.stringify(value)
    const sha256 = hash(bytes)
    objects.set(sha256, bytes)
    return sha256
  }
  for (const note of publicReleaseNotes(notes).sort(newest)) {
    const month = note.date.slice(0, 7)
    if (!months.has(month)) months.set(month, [])
    months.get(month).push({ id: note.id, sha256: add(note) })
  }
  const catalog = { schema: 1, audience: 'system', months: [...months].map(([month, notes]) => ({
    month, sha256: add({ schema: 1, notes }),
  })) }
  return { catalog, objects, sha256: hash(JSON.stringify(catalog)) }
}

export const writeReleaseNotes = async (archive, version, compiled) => {
  await mkdir(join(archive, 'notes'), { recursive: true })
  await mkdir(join(archive, 'objects'), { recursive: true })
  for (const [sha256, bytes] of compiled.objects) {
    const path = join(archive, 'objects', sha256 + '.json')
    await writeFile(path, bytes, { flag: 'wx' }).catch((error) => { if (error.code !== 'EEXIST') throw error })
    if (hash(await readFile(path)) !== sha256) throw new Error('Release note object disagrees: ' + sha256)
  }
  // A reused build directory may still hold objects from earlier releases.
  await writeFile(join(archive, 'note-objects'), [...compiled.objects.keys()].map((hash) => hash + '.json\n').join(''))
  await writeFile(join(archive, 'notes', version + '.json'), JSON.stringify({ ...compiled.catalog, version }))
}
