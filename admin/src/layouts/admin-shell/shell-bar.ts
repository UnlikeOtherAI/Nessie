import type { ScreenBarIcon, ScreenBarItem } from '@nessie/screen-bar'
import type { PublishedBar } from '../../navigation/screen-bar'
import type { PublishedShellItems } from '../../components/shared/screen-bar-actions'

type ShellBarNavigation = {
  showAccount: boolean
  canBack: boolean
  canForward: boolean
  labels: { back: string; forward: string; search: string; help: string }
  onBack: () => void
  onForward: () => void
  onSearch?: () => void
  onHelp: () => void
}

const button = (id: string, label: string, icon: ScreenBarIcon, priority: number, disabled = false): ScreenBarItem => ({
  id, label, icon, priority, disabled, kind: 'button', submit: false,
  accessibilityLabel: label, collapse: 'auto', primary: false,
  selected: false, tone: null, badge: null,
})

/** The tablet row reuses root controls and the shell's existing navigation ledger. */
export const buildShellBar = (
  teamLabel: string,
  shellItems: PublishedShellItems,
  navigation: ShellBarNavigation,
): PublishedBar => {
  const byId = new Map(shellItems.items.map((item) => [item.id, item]))
  const rootItems = (ids: readonly string[]): ScreenBarItem[] =>
    ids.flatMap((id) => {
      const item = byId.get(id)
      return item ? [item] : []
    })
  const items: ScreenBarItem[] = [
    button('back', navigation.labels.back, 'arrowLeft', 60, !navigation.canBack),
    button('forward', navigation.labels.forward, 'arrowRight', 55, !navigation.canForward),
    ...rootItems(['recents']),
    ...(navigation.onSearch ? [button('search', navigation.labels.search, 'search', 50)] : []),
    button('help', navigation.labels.help, 'circleHelp', 10),
    ...rootItems(['alerts', 'focus', ...(navigation.showAccount ? ['account'] : [])]),
  ]
  return {
    bar: { title: '', subtitle: null, leading: { kind: 'team', label: teamLabel }, items },
    onBack: null,
    handlers: {
      ...shellItems.handlers,
      back: navigation.onBack,
      forward: navigation.onForward,
      ...(navigation.onSearch ? { search: navigation.onSearch } : {}),
      help: navigation.onHelp,
    },
  }
}
