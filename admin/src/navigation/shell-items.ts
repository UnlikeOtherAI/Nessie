export type ShellItemId = 'recents' | 'alerts' | 'focus' | 'account'

export const shellItemsForRoot = (rootPath: string): readonly ShellItemId[] =>
  rootPath === '/channels' ? ['recents', 'alerts', 'focus', 'account'] : ['recents', 'alerts', 'account']
