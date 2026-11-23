import type { SidebarMenuModel } from '../../../components/shared/sidebar-menu/model'

/** Installed phone wrappers have fixed tabs; Clients owns their Finance doorway. */
export const withNativeFinanceDoorway = (
  model: SidebarMenuModel, native: boolean, label: string,
): SidebarMenuModel => native ? { ...model, groups: [{ id: 'native-finance', items: {
  status: 'ready', items: [{ id: 'finance', kind: 'row', label, leading: { icon: 'credits' }, to: '/finance' }],
} }, ...model.groups] } : model
