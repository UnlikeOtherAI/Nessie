import { phrases, resolveMarkdownLinkPresentation } from '../upstream/t3.js'
import type { Words } from './words'

/** A file or folder as T3 Code on the computer lists it. Its path starts at the session's own folder. */
export type FileEntry = { readonly path: string; readonly kind?: string; readonly ignored?: boolean }
/** One line of the tree of files. Only a folder whose contents are known has an `open`. */
export type FileLine = {
  readonly id: string
  readonly name: string
  readonly depth: number
  /** The file type's picture; a folder has none. */
  readonly icon?: string
  readonly open?: boolean
  readonly ignored?: true
}

const iconOf = (path: string): string => {
  const link = resolveMarkdownLinkPresentation('/' + path)
  return link.kind === 'file' ? link.icon : 'default'
}
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

type Node = { path: string; folder: boolean; ignored: boolean; children: Map<string, Node> }
const node = (path: string, folder: boolean): Node => ({ path, folder, ignored: false, children: new Map() })
const sorted = ({ children }: Node): Node[] => [...children.values()].sort((left, right) => (
  left.folder === right.folder
    ? nameOf(left.path).localeCompare(nameOf(right.path), undefined, { numeric: true, sensitivity: 'base' })
    : left.folder ? -1 : 1))

/** The files of a session as T3's own browser lists them: folders first, and those in `open` unfolded. */
export class FileTree {
  private readonly root = node('', true)

  constructor(entries: readonly FileEntry[]) {
    for (const { path, kind, ignored } of entries) {
      const parts = path.split('/').filter(Boolean)
      let at = this.root
      parts.forEach((part, index) => {
        const last = index === parts.length - 1
        const child = at.children.get(part) ?? node(parts.slice(0, index + 1).join('/'), !last || kind === 'directory')
        at.children.set(part, child)
        if (last) child.ignored = ignored === true
        at = child
      })
    }
  }

  /** What stands on screen: the unfolded folders, or everything whose path holds the words in `find`. */
  lines(open: ReadonlySet<string>, find = ''): FileLine[] {
    const words = find.trim().toLowerCase()
    const lines: FileLine[] = []
    const add = (parent: Node, depth: number): void => {
      for (const child of sorted(parent)) {
        const start = lines.length
        const inside = child.children.size > 0
        const unfolded = inside && (words !== '' || open.has(child.path))
        lines.push({
          id: child.path, name: nameOf(child.path), depth, ...(child.folder ? {} : { icon: iconOf(child.path) }),
          ...(inside ? { open: unfolded } : {}), ...(child.ignored ? { ignored: true } : {}),
        })
        if (unfolded) add(child, depth + 1)
        // A folder on the way to something found stays; one that led nowhere goes again.
        if (lines.length === start + 1 && !child.path.toLowerCase().includes(words)) lines.pop()
      }
    }
    add(this.root, 0)
    return lines
  }
}

/** `at` is the line's number after the change, or before it for a line that went. A `gap` stands between two places. */
export type ChangeLine = {
  readonly kind: 'added' | 'removed' | 'same' | 'gap'; readonly text: string; readonly at?: number
}
export type ChangedFile = {
  readonly id: string
  readonly name: string
  readonly folder: string
  readonly icon: string
  readonly added: number
  readonly removed: number
  /** Only an opened file brings its lines, the first of them if there are many; `more` says how many are left. */
  readonly lines?: readonly ChangeLine[]
  readonly more?: string
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/u
/** Git quotes a path with special letters in it, whose bytes it writes in octal, and ends one with a space in a tab. */
const unquoted = (path: string): string => {
  if (!path.startsWith('"')) return path.replace(/\t$/u, '')
  const escaped = path.slice(1, path.lastIndexOf('"')).replace(/%/gu, '%25')
    .replace(/\\([0-7]{3})/gu, (_, octal: string) => '%' + parseInt(octal, 8).toString(16).padStart(2, '0'))
    .replace(/\\(["\\])/gu, '$1')
  try { return decodeURIComponent(escaped) } catch { return escaped }
}
const pathIn = (line: string | undefined): string | null => {
  const path = unquoted(line?.slice(4) ?? '')
  return path === '' || path === '/dev/null' ? null : path.replace(/^[ab]\//u, '')
}

const fileOf = (text: string) => {
  const rows = text.split('\n')
  const start = rows.findIndex(row => row.startsWith('@@ '))
  const head = start < 0 ? rows : rows.slice(0, start)
  const named = (mark: string): string | undefined => head.find(row => row.startsWith(mark))
  const path = pathIn(named('+++ ')) ?? pathIn(named('--- '))
    ?? named('rename to ')?.slice('rename to '.length) ?? / b\/(.*)$/u.exec(rows[0] ?? '')?.[1] ?? rows[0] ?? ''
  const lines: ChangeLine[] = []
  let before = 0
  let after = 0
  for (const row of start < 0 ? [] : rows.slice(start)) {
    const hunk = HUNK.exec(row)
    if (hunk) {
      before = Number(hunk[1])
      after = Number(hunk[2])
      lines.push({ kind: 'gap', text: hunk[3] ?? '' })
    } else if (row.startsWith('+')) lines.push({ kind: 'added', text: row.slice(1), at: after++ })
    else if (row.startsWith('-')) lines.push({ kind: 'removed', text: row.slice(1), at: before++ })
    else if (row.startsWith(' ')) {
      lines.push({ kind: 'same', text: row.slice(1), at: after++ })
      before += 1
    }
  }
  const count = (kind: ChangeLine['kind']): number => lines.filter(line => line.kind === kind).length
  return { path, lines, added: count('added'), removed: count('removed') }
}

/** What a session changed, file by file, out of the one text Git makes of it. */
export class Changes {
  private readonly files: ReadonlyArray<ReturnType<typeof fileOf>>

  constructor(diff: string) {
    this.files = diff.split(/^diff --git /mu).filter(text => text.trim() !== '').map(fileOf)
  }

  /** `open` says for each opened file how many of its lines to show. */
  list(open: Readonly<Record<string, number>>, { say }: Words): ChangedFile[] {
    return this.files.map(({ path, lines, added, removed }) => {
      const shown = Object.hasOwn(open, path) ? open[path] : undefined
      const left = shown === undefined ? 0 : lines.length - shown
      return {
        id: path, name: nameOf(path), folder: path.slice(0, Math.max(0, path.lastIndexOf('/'))), icon: iconOf(path),
        added, removed, ...(shown === undefined ? {} : { lines: lines.slice(0, shown) }),
        ...(left > 0 ? { more: say(phrases.showMore(left)) } : {}),
      }
    })
  }
}
