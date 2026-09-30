import type { ScreenBar, ScreenBarItem } from './types'

const base = (id: string, label: string) => ({
  id, label, accessibilityLabel: null, icon: null, priority: 10, collapse: 'auto' as const,
  primary: false, disabled: false, selected: false, tone: null, badge: null,
})
const account: ScreenBarItem = { ...base('account', 'Account menu'), kind: 'account', collapse: 'never' }
const focus: ScreenBarItem = { ...base('focus', 'Turn focus on'), kind: 'focus', checked: false, collapse: 'never' }
const alerts: ScreenBarItem = { ...base('alerts', 'Alerts'), kind: 'button', submit: false,
  icon: 'notifications', badge: 3 }
const recents: ScreenBarItem = { ...base('recents', 'Recent channels'), kind: 'menu', icon: 'history', entries: [
  { kind: 'item', id: 'general', label: 'General', icon: 'message', checked: null, checkbox: false,
    disabled: false, detail: null, href: '/channels/general', external: false },
  { kind: 'separator', id: 'separator' }, { kind: 'note', id: 'note', label: 'Your recent channels' },
] }
const detail: ScreenBar = { title: 'Settings', subtitle: 'Connected account',
  leading: { kind: 'back', label: 'Back to Channels' }, items: [
    { ...base('save', 'Save'), kind: 'button', submit: true, primary: true, priority: 100 },
    { ...base('website', 'Website'), kind: 'link', icon: 'share', href: 'https://nessie.works', external: true },
    { ...base('archived', 'Show archived'), kind: 'toggle', icon: 'filter', checked: true }, recents,
  ] }

export const screenBarFixtures: Record<string, ScreenBar> = {
  'channels-root': { title: 'Channels', subtitle: null,
    leading: { kind: 'team', label: 'My team' }, items: [recents, alerts, focus, account] },
  'other-root': { title: 'Projects', subtitle: null,
    leading: { kind: 'team', label: 'My team' }, items: [recents, alerts, account] },
  detail,
  stage: { title: 'Edit document', subtitle: null, leading: { kind: 'back', label: 'Back to documents' },
    items: [{ ...base('done', 'Done'), kind: 'button', submit: false, icon: 'check' }] },
  panel: { title: 'Thread', subtitle: 'General', leading: { kind: 'back', label: 'Back to channel' }, items: [] },
  shell: { title: '', subtitle: null, leading: { kind: 'team', label: 'My team' },
    items: [recents, alerts, focus, account] },
}
