export const SCREEN_BAR_ICONS = {
  'plus': 'add',
  'search': 'search',
  'settings': 'settings',
  'ellipsis': 'more-horiz',
  'filter': 'filter-list',
  'refresh': 'refresh',
  'pencil': 'edit',
  'star': 'star',
  'notifications': 'notifications',
  'history': 'history',
  'users': 'group',
  'share': 'share',
  'trash': 'delete',
  'check': 'check',
  'x': 'close',
  'download': 'download',
  'upload': 'upload',
  'sliders': 'tune',
  'columns': 'vertical-split',
  'bookmark': 'bookmark',
  'mail': 'mail',
  'message': 'message'
} as const

export type ScreenBarIcon = keyof typeof SCREEN_BAR_ICONS
