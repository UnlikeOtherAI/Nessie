import type { MenuSource } from './menu-model'
import type { MenuSlot } from './menu-slots'
import { adminMenu, settingsMenu } from './menus/admin'
import { clientsMenu } from './menus/clients'
import { devMenu } from './menus/dev'
import { sessionsMenu } from './menus/dev-sessions'

/**
 * What fills each slot. `read` asks the API, `draw` writes the rows, and the
 * core does the rest: it reads when the list comes on screen, when the app
 * comes to the front and while the list stays open, keeps what the person
 * folded, and sends the rows to `MenuColumnView.swift` and `ShellColumn.kt`.
 */
export const menuSources = (device: { homeWidgets: boolean }): Readonly<Record<MenuSlot, MenuSource>> => ({
  '/comms': clientsMenu,
  '/dev': devMenu,
  '/dev/sessions': sessionsMenu,
  '/admin': adminMenu,
  '/settings': settingsMenu(device),
})
