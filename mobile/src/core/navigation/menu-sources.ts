import { adminMenu, settingsMenu } from '../../admin-host/menus'
import { defineMenu, type MenuSource } from './menu-model'
import type { MenuSlot } from './menu-slots'
import { clientsMenu } from './menus/clients'
import { devMenu } from './menus/dev'

/**
 * What fills each slot. `read` asks the API, `draw` writes the rows, and the
 * core does the rest: it reads when the list comes on screen, when the app
 * comes to the front and while the list stays open, keeps what the person
 * folded, and sends the rows to `MenuColumnView.swift` and `ShellColumn.kt`.
 * A row opens an address with `openCommand('/admin/agents')`, a group folds
 * with `menuFold`, and a source marks the row whose screen stands beside the
 * list (`markCurrent`). Admin and Your settings mark their own.
 *
 * A file of its own, because only Metro finds the web app's Admin lists: the
 * core and its tests are given sources and never load these.
 */
export const MENU_SOURCES: Readonly<Record<MenuSlot, MenuSource>> = {
  '/comms': clientsMenu,
  '/dev': devMenu,
  '/admin': defineMenu(adminMenu),
  '/settings': defineMenu(settingsMenu),
}
