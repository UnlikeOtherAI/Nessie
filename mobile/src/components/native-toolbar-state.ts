// `alerts` opens the admin's /alerts. The hosted admin answers it already
// (`NativeIPadToolbarBridge`); a native bell that sends it, badged with
// `unreadAlerts`, is a later native release — until then the account menu,
// which every shell opens, carries the Alerts row (docs/navigation/native-shell.md §10).
export type ToolbarAction = 'alerts' | 'back' | 'forward' | 'history' | 'help'

export type ToolbarState = {
  canBack: boolean
  canForward: boolean
  recentOpen: boolean
  /** The reader's unread alerts, for a native bell's badge. */
  unreadAlerts: number
}

export const DEFAULT_TOOLBAR_STATE: ToolbarState = {
  canBack: false,
  canForward: false,
  recentOpen: false,
  unreadAlerts: 0,
}
