/**
 * What Notes draws, worked out from rows the documents reads already return
 * (docs/plans/2026-11-17-family-teams/as-built.md → "Wave 2: Notes and Safe").
 * Pure, so the shelves' rules are tested without a browser.
 */

export type NoteShelf = 'family' | 'mine'

/** The fields of a page summary (`GET /api/knowledge-base/spaces/:id/page-summaries`) a shelf reads. */
export type NoteRow = {
  deletedAt?: string | null
  id: string
  kind: string
  status: string
  summary: string | null
  title: string
  transfer?: unknown
  updatedAt: string
}

export type ShelfNote = { id: string; line: string; shelf: NoteShelf; title: string; updatedAt: string }

/** The longest line a note's card shows; the page's `summary` holds the same line. */
export const NOTE_LINE_LENGTH = 140

/**
 * A note is a live document of its space. Folders, files, spreadsheets and the
 * other kinds a work team keeps there are document administration a family does
 * not need, so a shelf shows documents only, at any depth, newest change first.
 */
export const shelfNotes = (rows: readonly NoteRow[], shelf: NoteShelf): ShelfNote[] =>
  rows
    .filter((row) => row.kind === 'document' && row.status !== 'archived' && !row.deletedAt)
    .map((row) => ({ id: row.id, line: row.summary ?? '', shelf, title: row.title, updatedAt: row.updatedAt }))
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || left.id.localeCompare(right.id))

/**
 * The search field narrows both shelves by what their cards show: the title and
 * the line. Every word typed must appear, in any order and any case, so it
 * works the same in every language and asks nothing of the meaning.
 */
export const matchesNoteSearch = (note: Pick<ShelfNote, 'line' | 'title'>, query: string): boolean => {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const text = `${note.title} ${note.line}`.toLocaleLowerCase()
  return words.every((word) => text.includes(word))
}

const BLOCK_END = /<\/(p|h[1-6]|li|blockquote|pre|tr|div)>|<br\s*\/?>/gi

const ENTITIES: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"' }

const decode = (text: string): string =>
  text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16))
    if (entity.startsWith('#')) return String.fromCodePoint(Number.parseInt(entity.slice(1), 10))
    return ENTITIES[entity.toLowerCase()] ?? whole
  })

/**
 * The first line of a note's text, for its card: the body's first block with
 * any text, without its markup, at most `NOTE_LINE_LENGTH` characters. Null for
 * a note with no text yet. The editor writes it into the page's ordinary
 * `summary` as it saves, so the shelves read it from the summaries they already
 * load instead of opening every note.
 */
export const noteLine = (body: string): string | null => {
  const lines = body
    .replace(BLOCK_END, '\n')
    .replace(/<[^>]*>/g, '')
    .split('\n')
    .map((line) => decode(line).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  const first = lines[0]
  if (!first) return null
  return first.length > NOTE_LINE_LENGTH ? `${first.slice(0, NOTE_LINE_LENGTH - 1).trimEnd()}…` : first
}
