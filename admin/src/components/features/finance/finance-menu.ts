import navigation from './data/navigation.json'
import { FINANCE_MENU, financeMockPath } from './mock-routes'
import { FINANCE_MENU_ICONS, financeMenuOwner } from './finance-navigation'
import type { SidebarMenuModel, SidebarMenuRow } from '../../shared/sidebar-menu/model'

export const financeAuthoredMenus = new Set(['finance_menu', 'retail_menu', 'readonly_menu'])

/** Authored scenario destinations remain the authority; presentation only removes duplicate addresses. */
export const financeMenuModel = (screen: string, menuScreen: string, label: (key: string) => string,
  clientsLabel: string, frame: SidebarMenuModel['frame'] = 'aside'): SidebarMenuModel => {
  const maps = navigation.destinations as Record<string, Record<string, string>>
  const destinations = maps[screen] ?? maps[menuScreen] ?? maps.overview!
  const owner = FINANCE_MENU.find(id => destinations[id] === screen) ?? financeMenuOwner(screen)
  const seen = new Set<string>()
  const items: SidebarMenuRow[] = navigation.restricted.includes(screen)
    ? [{ id: 'clients', kind: 'row', label: clientsLabel, leading: { icon: 'contacts' },
      to: financeMockPath('clients_finance_off') }]
    : FINANCE_MENU.flatMap<SidebarMenuRow>(id => {
      const target = destinations[id]
      if (!target || seen.has(target) || frame === 'pane' && screen === 'retail_menu' && id === 'overview') return []
      seen.add(target)
      const shared = destinations.overview === 'readonly_finance'
      return [{ id, kind: 'row', label: label(shared ? id === 'overview' ? 'currentAccess' : 'sharedReceipts' : id),
        leading: { icon: FINANCE_MENU_ICONS[id] }, to: financeMockPath(target),
        selection: owner === id ? 'current' : undefined }]
    })
  return { frame, id: 'finance', label: label('title'), scrollKey: `finance-${frame}`,
    groups: [{ id: `finance-menu-${frame}`, items: { status: 'ready', items } }] }
}
