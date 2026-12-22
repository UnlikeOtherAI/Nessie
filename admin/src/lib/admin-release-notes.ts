export type ReleaseNote = {
  schema: 1; id: string; date: string; title: string; changes: string[]; pullRequest?: number
}
type Month = { month: string; sha256: string }
type Catalog = { schema: 1; version: string; months: Month[] }
type Reference = { id: string; sha256: string }
type Cursor = { months: Month[]; previous: Map<string, string>; pending: Reference[] }
export type ReleaseNotesPage = { available: boolean; notes: ReleaseNote[]; hasMore: boolean }
export type PublishedAdminRelease = { schema: 1; version: string; releaseVersion: string }
const HEX = /^[a-f0-9]{64}$/
const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/
const ID = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object')
const invalid = (): never => { throw new Error('Invalid release notes') }

const read = async (
  path: string, signal: AbortSignal, sha256?: string, maximum = 1_048_576,
): Promise<unknown | null> => {
  const response = await fetch('/.nessie-native-admin/' + path, {
    cache: 'no-cache', credentials: 'omit', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (response.status === 404 && !sha256) return null
  if (!response.ok || !response.body) throw new Error('Release notes unavailable')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maximum) invalid()
      chunks.push(value)
    }
  } finally { await reader.cancel() }
  const bytes = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  if (sha256) {
    const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
      .map((byte) => byte.toString(16).padStart(2, '0')).join('')
    if (actual !== sha256) invalid()
  }
  return JSON.parse(new TextDecoder().decode(bytes)) as unknown
}

export const readAdminReleaseHistory = async (signal: AbortSignal): Promise<PublishedAdminRelease[]> => {
  const value = await read('release-history.json', signal, undefined, 8_388_608)
  if (value === null) return []
  if (!record(value) || value.schema !== 1 || !Array.isArray(value.releases)) return invalid()
  const releases: unknown[] = value.releases
  const versions = new Set<string>()
  const numbers = new Set<string>()
  return releases.map((release) => {
    if (!record(release) || release.schema !== 1 || typeof release.version !== 'string' || !HEX.test(release.version)
      || typeof release.releaseVersion !== 'string' || !SEMVER.test(release.releaseVersion)
      || versions.has(release.version) || numbers.has(release.releaseVersion)) return invalid()
    versions.add(release.version)
    numbers.add(release.releaseVersion)
    return { schema: 1, version: release.version, releaseVersion: release.releaseVersion }
  })
}

const catalog = async (version: string, signal: AbortSignal): Promise<Catalog | null> => {
  if (!HEX.test(version)) invalid()
  const value = await read('notes/' + version + '.json', signal)
  if (value === null || (record(value) && value.audience !== 'system')) return null // Includes cached legacy catalogs.
  if (!record(value) || value.schema !== 1 || value.version !== version || !Array.isArray(value.months)
    || !value.months.every((month) => record(month) && typeof month.month === 'string'
      && /^[0-9]{4}-(0[1-9]|1[0-2])$/.test(month.month) && typeof month.sha256 === 'string' && HEX.test(month.sha256))) invalid()
  const result = value as Catalog
  if (new Set(result.months.map((month) => month.month)).size !== result.months.length) invalid()
  return result
}
const references = async (sha256: string, signal: AbortSignal): Promise<Reference[]> => {
  const value = await read('objects/' + sha256 + '.json', signal, sha256, 8_388_608)
  if (!record(value) || value.schema !== 1 || !Array.isArray(value.notes)
    || !value.notes.every((note) => record(note) && typeof note.id === 'string' && ID.test(note.id)
      && typeof note.sha256 === 'string' && HEX.test(note.sha256))) invalid()
  return (value as { notes: Reference[] }).notes
}
const note = async (ref: Reference, signal: AbortSignal): Promise<ReleaseNote> => {
  const value = await read('objects/' + ref.sha256 + '.json', signal, ref.sha256, 65_536)
  if (!record(value) || value.schema !== 1 || value.audience !== 'system' || value.id !== ref.id || typeof value.date !== 'string'
    || value.date !== ref.id.slice(0, 10) || typeof value.title !== 'string' || !value.title.trim()
    || value.title.length > 160 || !Array.isArray(value.changes) || !value.changes.length || value.changes.length > 40
    || !value.changes.every((line) => typeof line === 'string' && line.trim() && line.length <= 2000)
    || value.pullRequest !== undefined
      && (!Number.isSafeInteger(value.pullRequest) || Number(value.pullRequest) < 1)) invalid()
  return value as ReleaseNote
}

/** Only changed monthly indexes are read; each page loads at most ten note bodies. */
export const createReleaseNotesReader = (current: string | null | undefined, target: string) => {
  let cursor: Cursor | undefined
  return async (signal: AbortSignal): Promise<ReleaseNotesPage> => {
    let next = cursor && { ...cursor, months: [...cursor.months], pending: [...cursor.pending] }
    if (!next) {
      const [latest, previous] = await Promise.all([catalog(target, signal), current ? catalog(current, signal) : null])
      if (!latest) return { available: false, notes: [], hasMore: false }
      const old = new Map(previous?.months.map((month) => [month.month, month.sha256]))
      next = { months: latest.months.filter((month) => old.get(month.month) !== month.sha256)
        .sort((a, b) => b.month.localeCompare(a.month)), previous: old, pending: [] }
    }
    while (next.pending.length < 10 && next.months.length) {
      const month = next.months[0]!
      const old = next.previous.get(month.month)
      const [latest, previous] = await Promise.all([
        references(month.sha256, signal), old ? references(old, signal) : [],
      ])
      const known = new Set(previous.map((ref) => ref.id))
      next.pending.push(...latest.filter((ref) => !known.has(ref.id)).sort((a, b) => b.id.localeCompare(a.id)))
      next.months.shift()
    }
    const notes = await Promise.all(next.pending.slice(0, 10).map((ref) => note(ref, signal)))
    signal.throwIfAborted()
    next.pending.splice(0, 10)
    cursor = next // A failed or cancelled page never advances the reader.
    return { available: true, notes, hasMore: Boolean(next.pending.length || next.months.length) }
  }
}
