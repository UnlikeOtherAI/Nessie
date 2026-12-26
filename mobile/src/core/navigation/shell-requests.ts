import type { ScreenRequest } from './actions'
import type { NavigationController } from './controller'
import { HELP_ADDRESS } from './history-bar'
import { padListOf } from './stack-publisher'

/** A press in a native view. `columnRevision` numbers a request the iOS stack waits to have answered. */
export type NativeRequest = ScreenRequest & { columnRevision?: number | null }

/** The list column's history controls: `back`, `forward`, `alerts`, `help` or `open:<conversation>`. */
export const historyRequest = (navigation: NavigationController, value: string): void => {
  if (value === 'back') navigation.travelHistory(-1)
  else if (value === 'forward') navigation.travelHistory(1)
  else if (value === 'help') navigation.open(HELP_ADDRESS)
  else if (value === 'alerts') navigation.open('/alerts')
  else if (value.startsWith('open:')) {
    const channel = value.slice('open:'.length)
    if (navigation.getView().recent.includes(channel)) navigation.link(`/channels/${channel}`)
  }
}

/** What the iOS stack's own controls reach in the core. */
export type StackShell = {
  navigation: NavigationController
  signedIn(): boolean
  create(value: string): void
  /** A web address in what a person reads: a page of the app, or the browser. */
  follow(url: string): void
  openTeamPicker(): void
  toggleFocus(): void
  selectTab(key: string, path: string): void
  answer(request: number): void
  present(): void
}

/**
 * The iPad's sections column. The section a person stands in shows its list and otherwise stays as it is. One that has
 * no list, such as Docs, returns to its first screen.
 */
const chooseSection = (shell: StackShell, key: string): void => {
  const { state } = shell.navigation.getView()
  const tab = state.tabs.find(item => item.key === key)
  const { section } = padListOf(state)
  const stays = state.selected === key && section !== null && section !== 'settings'
  if (tab && !stays) shell.selectTab(key, tab.path)
}

export const stackRequest = (shell: StackShell, { id, value, columnRevision }: NativeRequest): void => {
  const { navigation } = shell
  const numbered = typeof columnRevision === 'number'
  if (numbered) shell.answer(columnRevision)
  if (id === 'open') (shell.signedIn() ? navigation.open : navigation.link)(value)
  else if (id === 'follow') shell.follow(value)
  else if (id === 'popped') navigation.popped(value)
  else if (id === 'back') navigation.back()
  else if (id === 'section') chooseSection(shell, value)
  else if (id === 'create') shell.create(value)
  else if (id === 'bar' && value === 'account') navigation.open('/account-menu')
  else if (id === 'bar' && value === 'team') shell.openTeamPicker()
  else if (id === 'bar' && value === 'focus' && shell.signedIn()) shell.toggleFocus()
  // The stack waits for its answer even when the request changed nothing.
  if (numbered) shell.present()
}
