import type { NativeLocale } from '../../i18n/native'
import type { SignedInSession } from '../contract'
import type { NavigationCopy } from './copy'
import {
  menuRequest, MOVE_DOWN, MOVE_UP, openCommand, RETRY_COMMAND, type MenuColumn, type MenuInput, type MenuRead,
  type MenuRefusal, type MenuSource,
} from './menu-model'
import { ReadRefusedError } from './read'
import type { MenuSlot } from './menu-slots'
import type { FoldStorage } from './storage'

/** What every list is drawn with. `current` is the screen beside the list, or null on a phone. */
export type MenuScene = {
  session: SignedInSession
  copy: NavigationCopy
  locale: NativeLocale
  besideList: boolean
  current: string | null
}

/** Rows ready to be sent. A publisher sends a list again only when its revision moved. */
export type DrawnMenu = { root: MenuSlot; revision: number; model: MenuColumn }

export type MenuTimer = { every(milliseconds: number, run: () => void): () => void }

const systemTimer: MenuTimer = {
  every: (milliseconds, run) => {
    const timer = setInterval(run, milliseconds)
    return () => clearInterval(timer)
  },
}

/** How often a list on screen is read again, as the web page did. */
export const MENU_REFRESH_MS = 30_000

/** Where the mailbox order is kept: the store the native Mail screens read, by the person and team. */
export type MailboxOrders = {
  read(userId: string, organizationId: string, teamId: string): readonly string[]
  write(userId: string, organizationId: string, teamId: string, ids: string[]): void
}

type Config = {
  orders?: MailboxOrders

  sources: Readonly<Record<MenuSlot, MenuSource>>
  folds: Pick<FoldStorage, 'expanded' | 'set'>
  /** Reads for the session that is signed in now. */
  read: MenuRead
  /** Sends one change for the signed-in person and answers its `data`. */
  write(path: string, body: unknown): Promise<unknown>
  open(address: string): void
  report(error: unknown): void
  timer?: MenuTimer
}

type List = {
  filters: Map<string, string>
  data: unknown
  read: boolean
  failed: boolean
  reading: boolean
  again: boolean
  revision: number
  json: string
  model: MenuColumn | null
  refused: MenuRefusal | null
  writing: boolean
}

const blank = (): List =>
  ({
    filters: new Map(), data: undefined, read: false, failed: false, reading: false, again: false,
    revision: 0, json: '', model: null, refused: null, writing: false,
  })

/**
 * Reads and draws the section lists that are on screen. A list keeps its rows
 * while it is read again, and what one read could not answer keeps its last
 * value; a list that never loaded says so and offers another try.
 */
export class MenuController {
  private lists = new Map<MenuSlot, List>()
  private scene: MenuScene | null = null
  private visible: readonly MenuSlot[] = []
  private foreground = true
  private stop: (() => void) | undefined
  private readonly listeners = new Set<() => void>()

  constructor(private readonly config: Config) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** The lists on screen and what they are drawn with. A list that was not on screen is read. */
  show(scene: MenuScene, visible: readonly MenuSlot[]): void {
    if (this.scene && this.scene.session.generation !== scene.session.generation) this.lists = new Map()
    const arrived = visible.filter(root => !this.visible.includes(root) || !this.lists.has(root))
    this.scene = scene
    this.visible = visible
    for (const root of visible) this.draw(root)
    for (const root of arrived) void this.read(root)
    this.schedule()
  }

  setForeground(foreground: boolean): void {
    if (foreground === this.foreground) return
    this.foreground = foreground
    if (foreground) this.refresh()
    this.schedule()
  }

  /** Drops off-screen list caches and raw API payloads under memory pressure or when backgrounded. */
  trimMemory(background: boolean): void {
    const visible = new Set(this.visible)
    for (const [root, list] of this.lists) {
      if (!visible.has(root)) {
        this.lists.delete(root)
      } else if (background) {
        // Keep the drawn model and diff hash intact while backgrounded; drop raw API payloads.
        list.data = undefined
      }
    }
  }

  /** Something changed that a list on screen may show. */
  refresh(): void { for (const root of this.visible) void this.read(root) }

  /** Nobody is signed in. No row of the last team stays in memory. */
  end(): void {
    this.scene = null
    this.visible = []
    this.lists = new Map()
    this.schedule()
  }

  drawn(root: MenuSlot): DrawnMenu | null {
    const list = this.lists.get(root)
    return list?.model ? { root, revision: list.revision, model: list.model } : null
  }

  /** A press in a list. False when the command is not one the core wrote. */
  press(root: MenuSlot, command: string, value = ''): boolean {
    if (command.startsWith('filter:')) {
      const list = this.lists.get(root)
      const entry = list?.model?.entries.find(row => row.commands.some(item =>
        item.id === command || item.items?.some(option => option.id === command)))
      const control = entry?.commands.find(item => item.role === 'menu'
        ? item.items?.some(option => option.id === command && !option.disabled)
        : item.id === command)
      if (!list || !control || control.disabled || !entry) return false
      const key = control.id
      const choice = control.role === 'search' ? value : control.role === 'more' ? entry.count
        : command.slice(key.length + 1)
      if (choice) list.filters.set(key, choice)
      else list.filters.delete(key)
      if (this.draw(root)) this.publish()
      return true
    }
    if (value === MOVE_UP || value === MOVE_DOWN) {
      this.move(root, command, value === MOVE_UP ? -1 : 1)
      return true
    }
    const request = menuRequest(command)
    if (!request) return false
    // A refusal is said until the person does anything else in the list.
    const list = this.lists.get(root)
    if (list?.refused) {
      list.refused = null
      if (this.draw(root)) this.publish()
    }
    if (request.kind === 'act') void this.act(root, request.command)
    else if (request.kind === 'open') this.config.open(request.address)
    else if (request.kind === 'retry') void this.read(root)
    else {
      // A disclosure can have a saved key of its own, separate from the destination's row id.
      const entry = list?.model?.entries.find(row => row.commands.some(item =>
        item.role === 'disclosure' && item.id === command && !item.disabled))
      if (!entry || !list || !this.scene) return true
      const source = this.config.sources[root]
      const opening = entry.expanded !== true
      this.config.folds.set(source.id, request.id, opening)
      if (this.draw(root)) this.publish()
      if (opening && source.readOnExpand?.(request.id, this.input(this.scene, source, list))) {
        void this.read(root, true)
      }
    }
    return true
  }

  /** One change at a time; the list is read again whatever the answer was. */
  private async act(root: MenuSlot, command: string): Promise<void> {
    const { scene } = this
    const source = this.config.sources[root]
    const list = this.lists.get(root)
    if (!scene || !list || list.writing) return
    const write = source.act?.(command, list.data, this.input(scene, source, list))
    if (!write) return
    list.writing = true
    let refused: MenuRefusal | null
    try {
      refused = write.refusal(await this.config.write(write.path, write.body))
    } catch (error) {
      refused = write.refusal(undefined, error instanceof ReadRefusedError ? error.status : undefined)
      this.config.report(error)
    }
    list.writing = false
    // Another person or team signed in while the change was on its way.
    if (this.lists.get(root) !== list) return
    list.refused = refused
    if (this.draw(root)) this.publish()
    await this.read(root)
  }

  /** Swaps a mailbox row with its neighbour and keeps the order of them all. */
  private move(root: MenuSlot, id: string, step: -1 | 1): void {
    const { scene } = this
    if (!scene) return
    const ids = this.lists.get(root)?.model?.entries.filter(entry => entry.reorder).map(entry => entry.id) ?? []
    const from = ids.indexOf(id)
    const to = from + step
    if (from < 0 || to < 0 || to >= ids.length) return
    ids.splice(to, 0, ...ids.splice(from, 1))
    const { user, context } = scene.session.me
    this.config.orders?.write(user.id, context.organizationId, context.teamId, ids)
    if (this.draw(root)) this.publish()
  }

  private schedule(): void {
    const due = this.foreground && this.visible.length > 0
    if (due) this.stop ??= (this.config.timer ?? systemTimer).every(MENU_REFRESH_MS, () => this.refresh())
    else {
      this.stop?.()
      this.stop = undefined
    }
  }

  private async read(root: MenuSlot, expanding = false): Promise<void> {
    const { scene } = this
    const source = this.config.sources[root]
    const list = this.lists.get(root)
    if (!scene || !list) return
    if (list.reading) {
      // What changed while a read was on its way is in the next one.
      list.again = true
      return
    }
    list.reading = true
    try {
      list.data = await source.read(this.config.read, this.input(scene, source, list), list.data, {
        expanding: expanding && list.data !== undefined,
        publish: data => {
          if (this.lists.get(root) !== list) return
          list.data = data
          list.read = true
          if (this.draw(root)) this.publish()
        },
      })
      list.read = true
      list.failed = false
    } catch (error) {
      list.failed = true
      if (this.lists.get(root) === list) this.config.report(error)
    }
    list.reading = false
    if (this.lists.get(root) !== list) return
    if (this.draw(root)) this.publish()
    if (!list.again) return
    list.again = false
    if (this.visible.includes(root)) await this.read(root)
  }

  private input(scene: MenuScene, source: MenuSource, list: List): MenuInput {
    return {
      me: scene.session.me, copy: scene.copy, locale: scene.locale, besideList: scene.besideList,
      current: scene.besideList ? scene.current : null,
      filters: list.filters,
      mailboxOrder: this.config.orders?.read(
        scene.session.me.user.id, scene.session.me.context.organizationId, scene.session.me.context.teamId),
      expanded: (group, startsOpen) => this.config.folds.expanded(source.id, group, startsOpen),
    }
  }

  /** True when the rows are different from the ones drawn last. */
  private draw(root: MenuSlot): boolean {
    const { scene } = this
    if (!scene) return false
    const list = this.lists.get(root) ?? blank()
    this.lists.set(root, list)
    if (!this.foreground && list.data === undefined && list.model !== null) return false
    const model = this.model(root, list, scene)
    const json = JSON.stringify(model)
    if (json === list.json) return false
    list.json = json
    list.model = model
    list.revision += 1
    return true
  }

  private model(root: MenuSlot, list: List, scene: MenuScene): MenuColumn {
    const source = this.config.sources[root]
    const column = source.draw(list.read ? list.data : undefined, this.input(scene, source, list))
    if (list.refused) {
      const { title, body, address } = list.refused
      return { ...column, entries: [{
        id: 'refused', kind: 'error', depth: 0, title, hint: body,
        commands: [{
          id: address ? openCommand(address) : RETRY_COMMAND, label: `${title} ${body}`, role: 'select',
          disabled: false,
        }],
      }, ...column.entries] }
    }
    if (!list.failed || list.read) return column
    const { failed, retry } = scene.copy.list
    return { ...column, entries: [...column.entries, {
      id: 'failed', kind: 'error', depth: 0, title: failed, hint: retry,
      commands: [{ id: RETRY_COMMAND, label: `${failed} ${retry}`, role: 'select', disabled: false }],
    }] }
  }

  private publish(): void { for (const listener of [...this.listeners]) listener() }
}

/** The name in the bar above a section's list. */
export const menuTitle = (root: MenuSlot, copy: NavigationCopy): string => {
  switch (root) {
    case '/comms': return copy.tabs.comms
    case '/dev': return copy.tabs.dev
    case '/dev/sessions': return copy.dev.sessions
    case '/admin': return copy.tabs.admin
    case '/settings': return copy.list.settings
  }
}
