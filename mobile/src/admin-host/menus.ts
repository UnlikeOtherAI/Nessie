import menus from '@nessie/admin-menus'
import type { MenuColumn } from '../../../admin/src/lib/interface/catalogue.generated'
import type {
  AdminMenuFacts, AdminMenuInput, AdminMenuRead,
} from '../../../admin/src/pages/admin/native-admin/host/contract'
import type { NativeLocale } from '../i18n/native'
import { menuWords } from './menu-words'

/**
 * The Admin and Your settings lists, for the two empty slots of `src/core/navigation/menu-sources.ts`:
 *
 *   '/admin': defineMenu(adminMenu), '/settings': defineMenu(settingsMenu)
 *
 * Both have the shape of `MenuSource`. The rows, who sees them, their words and their marks come from the web
 * app's own model (admin/src/layouts/admin-shell/admin-menu), read without a page, so a page added to Admin is
 * in the native list too.
 *
 * `draw` answers a `MenuColumn`: `{ id, label, entries }`, where `label` is the name of the list and each
 * entry is one row that opens a screen:
 *
 *   { id: 'admin-home-workflows', kind: 'row', depth: 0, title: 'Workflows', icon: 'automations',
 *     badge: '3', badgeLabel: 'Failed workflow runs: 3', selected: true,
 *     commands: [{ id: 'open:/admin/automations?tab=workflows', label: 'Workflows', role: 'select',
 *       disabled: false }] }
 *
 * `icon` is a name both design systems have. Google is the one row without a mark, because its mark is a
 * picture. `badge` is there only when something failed, and `selected` only on the row whose screen is beside
 * the list, including the screens under it. The caller must not mark a row again: People also covers Teams
 * and Organisation, which an address alone does not say.
 *
 * `read` asks who may see the rows that depend on billing, the organisation and the team. It needs
 * `get.total(path)`, the `meta.total` of an answer, for the number of failed runs. Your settings reads nothing.
 */
export type AdminMenuScene = Omit<AdminMenuInput, 'locale'> & { locale: NativeLocale }

export const adminMenu = {
  id: 'admin',
  root: '/admin',
  read: (get: AdminMenuRead, input: AdminMenuScene, previous?: AdminMenuFacts): Promise<AdminMenuFacts> =>
    menus.read(get, input, previous),
  draw: (facts: AdminMenuFacts | undefined, input: AdminMenuScene): MenuColumn =>
    menus.admin(facts, input, menuWords(input.locale)),
}

export const settingsMenu = {
  id: 'settings',
  root: '/settings',
  read: (): Promise<null> => Promise.resolve(null),
  draw: (_nothing: null | undefined, input: AdminMenuScene): MenuColumn =>
    menus.settings(input, menuWords(input.locale)),
}
