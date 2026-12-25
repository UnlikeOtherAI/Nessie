/** The files of a space as an HTML file among them sees them: by their names and folders, as a website would lie. */

export type SpaceFile = {
  id: string
  title: string
  parent?: string
  /** Folders and documents only lend their names. */
  file: boolean
  /** Changes whenever what the file holds does. */
  version: string
}

const SCHEME = /^[a-z][a-z\d+.-]*:/i

const decoded = (words: string): string => {
  try { return decodeURIComponent(words) } catch { return words }
}

/** The folders and the name an address leads to from this folder, or null for one that leaves the space. */
export const resolveAddress = (address: string, folder: readonly string[]): string[] | null => {
  const text = (address.trim().split(/[?#]/)[0] ?? '').replace(/\\/g, '/')
  if (!text || text.startsWith('//') || SCHEME.test(text)) return null
  const steps = text.startsWith('/') ? [] : [...folder]
  for (const part of text.split('/')) {
    if (part === '..') steps.pop()
    else if (part !== '' && part !== '.') steps.push(decoded(part))
  }
  return steps
}

export class SpaceFiles {
  private readonly ids: ReadonlyMap<string, SpaceFile>
  private readonly places = new Map<string, SpaceFile>()

  constructor(files: readonly SpaceFile[]) {
    this.ids = new Map(files.map(file => [file.id, file]))
    for (const file of files) if (file.file) this.places.set(this.namesOf(file.id).join('\n'), file)
  }

  /** A file by its page. Nothing else in the space has bytes a page may show. */
  byId(id: string): SpaceFile | undefined {
    const found = this.ids.get(id)
    return found?.file ? found : undefined
  }

  at(address: string, folder: readonly string[]): SpaceFile | undefined {
    const names = resolveAddress(address, folder)
    return names ? this.places.get(names.join('\n')) : undefined
  }

  folderOf(id: string): string[] { return this.namesOf(id).slice(0, -1) }

  key(id: string): string { return `${id}:${this.ids.get(id)?.version ?? ''}` }

  private namesOf(id: string): string[] {
    const names: string[] = []
    const seen = new Set<string>()
    for (let at = this.ids.get(id); at && !seen.has(at.id); at = this.ids.get(at.parent ?? '')) {
      seen.add(at.id)
      names.unshift(at.title)
    }
    return names
  }
}
