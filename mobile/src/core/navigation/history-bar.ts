import type { NavigationCopy } from './copy'
import { fieldsOf, rowsOf, textOf } from './read'

/** What the list column's history controls show (`PadColumnHistory.swift`, `HistoryRow.kt`). */
export type HistoryChrome = {
  canBack: boolean
  canForward: boolean
  back: string
  forward: string
  recent: string
  noRecent: string
  help: string
  places: readonly { id: string; title: string }[]
}

/** Where the web's help button leads (`AdminShellLayout.tsx`). */
export const HELP_ADDRESS = '/feedback'

type Read = () => Promise<unknown>

/**
 * Names the recent conversations. An address carries no name, so the
 * conversations are read once a new one has to be shown. A direct message has
 * no name of its own and one that is gone has none either: both are left out.
 */
export class RecentNames {
  private names = new Map<string, string | null>()
  private reading = false
  private generation = ''

  constructor(private readonly read: Read, private readonly changed: () => void,
    private readonly failed: (error: unknown) => void) {}

  chrome(
    generation: string, history: { canBack: boolean; canForward: boolean },
    recent: readonly string[], copy: NavigationCopy,
  ): HistoryChrome {
    if (generation !== this.generation) {
      this.generation = generation
      this.names = new Map()
      this.reading = false
    }
    if (recent.some(id => !this.names.has(id))) void this.learn(recent)
    return {
      ...history, ...copy.history,
      places: recent.flatMap(id => {
        const title = this.names.get(id)
        return title ? [{ id, title }] : []
      }),
    }
  }

  private async learn(wanted: readonly string[]): Promise<void> {
    if (this.reading) return
    this.reading = true
    const { generation } = this
    try {
      const rows = rowsOf(await this.read())
      if (generation !== this.generation) return
      for (const id of wanted) this.names.set(id, null)
      for (const row of rows) {
        const fields = fieldsOf(row)
        const title = textOf(fields.type) === 'dm' ? '' : textOf(fields.label)
        this.names.set(textOf(fields.id), title || null)
      }
      this.reading = false
      this.changed()
    } catch (error) {
      // Left unnamed: the next screen that is opened tries again.
      if (generation !== this.generation) return
      this.reading = false
      this.failed(error)
    }
  }
}
