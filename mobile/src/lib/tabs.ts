import type { ComponentProps } from 'react'
import type MaterialIcons from '@expo/vector-icons/MaterialIcons'
import type { TabRole } from 'react-native-bottom-tabs'
import type { SFSymbol } from 'sf-symbols-typescript'

type MaterialIconName = ComponentProps<typeof MaterialIcons>['name']

// The bottom tabs are the top-level sections of Nessie. The core says which one
// is open. iOS draws SF Symbols, Android Material icons. The Search tab has the
// iOS 26 search role, so it stands apart on the trailing edge.
export type FamilyTabKey = 'family-home' | 'family-chat' | 'family-lists' | 'family-calendar' | 'family-notes'
  | 'family-helpers' | 'family-safe' | 'family-parents' | 'family-me' | 'family-help' | 'family-more'

export type TabKey = 'channels' | 'comms' | 'finance' | 'projects' | 'dev' | 'knowledge' | 'tables' | 'admin' | 'search'
  | `project:${string}` | FamilyTabKey

export type TabDef = {
  key: TabKey
  title: string
  path: string
  sfSymbol: SFSymbol
  materialIcon: MaterialIconName
  role?: TabRole
}

export const TABS: TabDef[] = [
  {
    key: 'channels',
    title: 'Channels',
    path: '/channels',
    sfSymbol: 'bubble.left',
    materialIcon: 'chat-bubble-outline',
  },
  {
    key: 'comms',
    title: 'Clients',
    path: '/comms',
    sfSymbol: 'tray.full',
    materialIcon: 'inbox',
  },
  {
    key: 'projects',
    title: 'Projects',
    path: '/projects',
    sfSymbol: 'folder',
    materialIcon: 'folder-open',
  },
  {
    key: 'knowledge',
    title: 'Docs',
    path: '/knowledge-base',
    sfSymbol: 'book',
    materialIcon: 'menu-book',
  },
  {
    key: 'admin',
    title: 'Admin',
    path: '/admin',
    sfSymbol: 'gearshape',
    materialIcon: 'settings',
  },
  {
    key: 'search',
    title: 'Search',
    path: '/search',
    sfSymbol: 'magnifyingglass',
    materialIcon: 'search',
    role: 'search',
  },
]

export const nativeTabTitles = (labels: Partial<Record<TabKey, string>>, tabs = TABS): TabDef[] =>
  tabs.map((tab) => ({ ...tab, title: tabs === TABS ? labels[tab.key] ?? tab.title : tab.title }))
