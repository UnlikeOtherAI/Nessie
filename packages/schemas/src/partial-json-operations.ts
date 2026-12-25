import { committedPrefix, createJsonLexer } from './partial-json-lexer.js'

/** One string value inside an array item, as far as it has arrived. */
export type PartialField = { text: string; complete: boolean }
export type PartialItem = Readonly<Record<string, PartialField | undefined>>

export type PartialJsonItemScanner = {
  push: (fragment: string) => void
  /** The array's items in order, each growing as it streams. */
  items: () => readonly PartialItem[]
  /** Completed top-level string fields, such as `pageId`. */
  fields: () => Readonly<Record<string, string>>
  error: () => string | null
}

/**
 * Reads a streaming `<arrayKey>: [{…}]` whose items carry different string
 * fields, such as a package edit's `operations`. A field named twice in one
 * item fails the scan, because `JSON.parse` would keep the other one.
 */
export const createPartialJsonItemScanner = (arrayKey: string): PartialJsonItemScanner => {
  const items: Record<string, { raw: string; complete: boolean }>[] = []
  const topLevel: Record<string, string> = {}
  let failure: string | null = null
  let write: ((text: string) => void) | null = null
  let finish: (() => void) | null = null

  const lexer = createJsonLexer({
    appendText: (text) => write?.(text),
    beginValue: (path) => {
      write = null
      finish = null
      if (path.length === 3 && path[0] === arrayKey && typeof path[1] === 'number' && typeof path[2] === 'string') {
        while (items.length <= path[1]) items.push({})
        const item = items[path[1]]!
        if (Object.hasOwn(item, path[2])) {
          failure = `Duplicate "${path[2]}" key in one ${arrayKey} item`
          return 'ignore'
        }
        const field = { raw: '', complete: false }
        item[path[2]] = field
        write = (text) => { field.raw += text }
        finish = () => { field.complete = true }
        return 'capture'
      }
      if (path.length === 1 && typeof path[0] === 'string') {
        const key = path[0]
        let value = ''
        write = (text) => { value += text }
        finish = () => { topLevel[key] = value }
        return 'capture'
      }
      return 'ignore'
    },
    endValue: () => finish?.(),
    fail: (message) => { failure ??= message },
  })

  return {
    error: () => failure,
    fields: () => topLevel,
    items: () => items.map((item) => Object.fromEntries(Object.entries(item).map(([key, field]) =>
      [key, { text: committedPrefix(field.raw), complete: field.complete }]))),
    push: (fragment) => { if (failure === null) lexer.push(fragment) },
  }
}
