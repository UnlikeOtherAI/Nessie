import assert from 'node:assert/strict'
import { faults, meOf, sessionOf } from './core-fixtures'
import { navigationCopy } from './navigation/copy'
import { MENU_REFRESH_MS, MenuController, type MenuScene } from './navigation/menu-controller'
import {
  defineMenu, menuFold, menuRow, type MenuColumn, type MenuInput, type MenuSource,
} from './navigation/menu-model'

export const COPY = navigationCopy('en-GB')
export const INPUT: MenuInput = {
  me: meOf(), copy: COPY, locale: 'en-GB', besideList: false, current: null, expanded: (_id, startsOpen) => startsOpen,
}
export const SCENE: MenuScene = { session: sessionOf(), copy: COPY, locale: 'en-GB', besideList: false, current: null }
export const ids = (column: MenuColumn | undefined): string[] => column?.entries.map(({ id }) => id) ?? []

/** A list with one row for each name it reads. */
export const names = (id: string, root: string): MenuSource => defineMenu<string[]>({
  id, root,
  read: async get => await get(`/${id}`) as string[],
  draw: (rows = [], input) => ({ id, label: id, entries: [
    menuRow('top', id, root), ...menuFold({ id: 'group', title: 'Group', rows: rows.map(name =>
      menuRow(name, name, `${root}/${name}`)) }, input),
  ] }),
})

export const setUp = (read: (path: string) => Promise<unknown>, dev = names('dev', '/dev')) => {
  const { report, messages } = faults()
  const opened: string[] = []
  const folds = new Map<string, boolean>()
  let tick: (() => void) | null = null
  const menus = new MenuController({
    sources: {
      '/comms': names('comms', '/comms'), '/dev': names('dev', '/dev'),
      '/dev/sessions': names('dev-sessions', '/dev/sessions'),
      '/admin': names('admin', '/admin'), '/settings': names('settings', '/settings'), [dev.root]: dev,
    },
    folds: {
      expanded: (menu, group, startsOpen) => folds.get(`${menu}/${group}`) ?? startsOpen,
      set: (menu, group, open) => { folds.set(`${menu}/${group}`, open) },
    },
    read: Object.assign(read, { total: () => Promise.resolve(0) }),
    write: () => Promise.resolve({ ok: true }),
    open: address => { opened.push(address) },
    report,
    timer: { every: (milliseconds, run) => {
      assert.equal(milliseconds, MENU_REFRESH_MS)
      tick = run
      return () => { tick = null }
    } },
  })
  return { menus, messages, opened, tick: () => tick?.(), ticking: () => tick !== null }
}
