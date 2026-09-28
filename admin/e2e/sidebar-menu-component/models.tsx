// The six menus as models: what each holds today, written out by hand from
// the fixture organisation `admin/e2e/sidebar-menus` draws the real menus
// with. A state here is named as that suite names it, so the component's
// drawing can be set beside the real menu's.
import { useEffect, useState, type ReactNode } from 'react'

import { IdentityTile } from '../../src/components/primitives/IdentityTile'
import { Pill } from '../../src/components/primitives/Pill'
import { ProjectAvatar } from '../../src/components/primitives/ProjectAvatar'
import type { IconName } from '../../src/components/primitives/icons'
import {
  sidebarBranch,
  type SidebarBranchAdapter,
  type SidebarMenuAction,
  type SidebarMenuChildren,
  type SidebarMenuItem,
  type SidebarMenuModel,
  type SidebarMenuRow,
} from '../../src/components/shared/sidebar-menu'

const nothing = () => undefined

export type MenuSizes = { picture: number }

const person = (label: string, initials: string, size: number): ReactNode => (
  <IdentityTile
    background="var(--accent)"
    color="var(--on-accent)"
    fallback={{ kind: 'initials', text: initials }}
    imageUrl={null}
    label={label}
    size={size}
  />
)

const agent = (label: string, size: number): ReactNode => (
  <IdentityTile
    background="var(--accent-soft)"
    color="var(--thinking)"
    fallback={{ kind: 'glyph', glyph: '⚡' }}
    imageUrl={null}
    label={label}
    size={size}
  />
)

const project = (emoji: string | null, size: number): ReactNode =>
  <ProjectAvatar avatarEmoji={emoji} size={size} token={null} />

const ready = (items: SidebarMenuItem[], more?: { label: string; to: string }): SidebarMenuChildren =>
  ({ items, ...(more ? { more } : {}), status: 'ready' })

const row = (id: string, label: string, extra: Partial<SidebarMenuRow> = {}): SidebarMenuRow =>
  ({ id, kind: 'row', label, onSelect: nothing, ...extra })

const link = (id: string, label: string, icon: IconName, extra: Partial<SidebarMenuRow> = {}) =>
  row(id, label, { leading: { icon }, onSelect: undefined, to: `/${id}`, ...extra })

const star = (starred: boolean) => ({ label: starred ? 'Remove star' : 'Star', onToggle: nothing, starred })
const toggle = (name: string) => ({
  labels: { collapse: `Collapse ${name}`, expand: `Expand ${name}` },
  mode: 'toggle' as const,
})
const action = (id: string, label: string, icon: IconName): SidebarMenuAction =>
  ({ icon, id, label, onPress: nothing })
const count = (value: number) => ({ label: `${value} open`, text: String(value) })

const channel = (id: string, label: string, extra: Partial<SidebarMenuRow> = {}) =>
  row(id, label, { leading: { icon: 'channel' }, prewarm: `/channels/${id}`, star: star(false), ...extra })

const CONVERSATIONS = [
  'March invoice review', 'Release checklist for the mobile app', 'Hiring plan',
  'Database migration', 'Incident follow-up',
]

const useLater = (delayMs: number) => {
  const [arrived, setArrived] = useState(delayMs === 0)
  const [retried, setRetried] = useState(false)
  useEffect(() => {
    if (arrived) return undefined
    const timer = window.setTimeout(() => setArrived(true), delayMs)
    return () => window.clearTimeout(timer)
  }, [arrived, delayMs])
  return { arrived, retried, retry: () => setRetried(true) }
}

/** An agent's conversations, which arrive after the row is opened. */
const Conversations: SidebarBranchAdapter<{ delayMs: number; fail?: boolean }> = ({ children, params }) => {
  const state = useLater(params.delayMs)
  if (!state.arrived) return children({ label: 'Loading conversations…', status: 'loading' })
  if (params.fail && !state.retried) {
    return children({
      message: 'Conversations could not be loaded.',
      onRetry: state.retry,
      retryLabel: 'Retry',
      status: 'error',
    })
  }
  return children(ready([
    row('new', 'New conversation', { leading: { icon: 'plus' }, tone: 'quiet' }),
    ...CONVERSATIONS.map((title, index) => row(`conversation-${index}`, title, {
      leading: <span />, testId: 'agent-session-sidebar-row', unread: index === 1 ? 2 : 0,
    })),
  ], { label: 'Show more', to: '/channels/cto' }))
}

const channels = ({ picture }: MenuSizes): SidebarMenuModel => ({
  frame: 'aside',
  groups: [
    {
      id: 'top',
      items: ready([row('threads', 'Threads', { unread: 5 }), row('unread', 'Unread messages')]),
    },
    {
      domId: 'sidebar-nav-starred',
      header: { icon: 'star', label: 'Starred' },
      id: 'starred',
      items: ready([
        channel('watercooler', 'Watercooler', { star: star(true) }),
        row('starred-research', 'Research', {
          children: ready([channel('findings', 'Findings', { star: star(true) })]),
          emphasis: 'strong', expansion: { mode: 'open' }, leading: project('🔬', picture), star: star(true),
        }),
        row('jakub', 'Jakub Rafaj', { leading: person('Jakub Rafaj', 'JR', picture), star: star(true) }),
      ]),
    },
    {
      domId: 'sidebar-nav-projects',
      header: { action: action('new-project', 'New project', 'plus'), label: 'Projects' },
      id: 'projects',
      items: ready([
        row('delivery', 'Delivery', {
          children: ready([
            channel('general', 'General'),
            channel('design-review', 'Design review', { selection: 'current', unread: 3 }),
            channel('leadership', 'Leadership', { leading: { icon: 'lock' } }),
          ]),
          emphasis: 'strong', expansion: toggle('Delivery'), leading: project('🚚', picture),
          menu: {
            items: [action('add-channel', 'Add channel', 'plus'), action('settings', 'Project settings', 'settings')],
            label: 'Actions for Delivery',
          },
          selection: 'ancestor', star: star(false),
        }),
        row('website', 'Website', {
          children: ready([{ id: 'none', kind: 'note', text: 'There are no channels yet.', tone: 'quiet' }]),
          emphasis: 'strong', expansion: toggle('Website'), leading: project(null, picture),
          menu: { items: [action('settings', 'Project settings', 'settings')], label: 'Actions for Website' },
          star: star(false),
        }),
      ]),
    },
    {
      domId: 'sidebar-nav-channels',
      header: { action: action('new-channel', 'New channel', 'plus'), label: 'Shared channels' },
      id: 'shared',
      items: ready([
        channel('announcements', 'Announcements'),
        channel('exec', 'Exec', { leading: { icon: 'lock' }, unread: 2 }),
      ]),
    },
    {
      domId: 'sidebar-nav-direct-messages',
      header: { action: action('new-chat', 'Start a new chat', 'plus'), label: 'Direct messages' },
      id: 'dms',
      items: ready([
        row('pa', 'Personal Assistant', {
          children: sidebarBranch(Conversations, { delayMs: 0 }),
          expansion: toggle('conversations with Personal Assistant'),
          leading: agent('Personal Assistant', picture), star: star(false),
        }),
        row('self', 'Alex Example', { hint: 'you', leading: person('Alex Example', 'AE', picture), star: star(false) }),
        row('cto', 'CTO', {
          children: sidebarBranch(Conversations, { delayMs: 600 }),
          expansion: toggle('conversations with CTO'), leading: agent('CTO', picture),
        }),
        row('designer', 'Designer', {
          children: sidebarBranch(Conversations, { delayMs: 0, fail: true }),
          expansion: toggle('conversations with Designer'), leading: agent('Designer', picture), unread: 1,
        }),
        row('group', 'Jakub Rafaj, Maya Chen, Tom Baker', {
          leading: (
            <IdentityTile
              background="var(--overlay)" color="var(--tx2)"
              fallback={{ kind: 'glyph', glyph: '👥' }} imageUrl={null} label="Group" size={picture}
            />
          ),
        }),
      ]),
    },
  ],
  id: 'channels',
  label: 'Channels',
  scrollKey: 'fixture:channels',
})

const projects = ({ picture }: MenuSizes): SidebarMenuModel => ({
  frame: 'aside',
  groups: [
    {
      header: { icon: 'star', label: 'Starred' },
      id: 'starred',
      items: ready([row('starred-research', 'Research', {
        children: ready([]), emphasis: 'strong', expansion: toggle('Research'),
        leading: project('🔬', picture),
        menu: { items: [action('settings', 'Project settings', 'settings')], label: 'Actions for Research' },
        onSelect: undefined, star: star(true), to: '/projects/research',
      })]),
    },
    {
      header: { action: action('new-project', 'New project', 'plus'), label: 'Projects' },
      id: 'projects',
      items: ready([
        row('delivery', 'Delivery', {
          children: ready([
            link('overview', 'Overview', 'gauge'),
            link('boards', 'Boards (4)', 'columns', {
              actions: [action('new-board', 'New board', 'plus')],
              children: ready([
                row('delivery-board', 'Delivery board', { leading: { icon: 'columns' }, onSelect: undefined, to: '/board' }),
                row('sprint-board', 'Sprint board', {
                  leading: <span aria-hidden="true">🏃</span>, onSelect: undefined, selection: 'current',
                  to: '/board?board=sprint',
                }),
              ]),
              expansion: toggle('boards'), selection: 'ancestor',
            }),
            link('backlog', 'Backlog', 'checklist'),
            link('insights', 'Insights', 'barChart'),
            link('docs', 'Docs (1)', 'book'),
            link('dashboards', 'Dashboards', 'pieChart'),
            link('settings', 'Settings', 'settings'),
          ]),
          emphasis: 'strong', expansion: toggle('Delivery'), leading: project('🚚', picture),
          menu: { items: [action('settings', 'Project settings', 'settings')], label: 'Actions for Delivery' },
          onSelect: undefined, selection: 'ancestor', star: star(false), to: '/projects/delivery',
        }),
        row('website', 'Website', {
          children: ready([]), emphasis: 'strong', expansion: toggle('Website'),
          leading: project(null, picture),
          menu: { items: [action('settings', 'Project settings', 'settings')], label: 'Actions for Website' },
          onSelect: undefined, star: star(false), to: '/projects/website',
        }),
        row('directory', 'Browse all projects', { onSelect: undefined, to: '/projects/directory', tone: 'quiet' }),
      ]),
    },
  ],
  id: 'projects',
  label: 'Projects',
})

const PERSONAL: Array<[string, IconName]> = [
  ['Profile', 'person'], ['Notifications', 'notifications'], ['Appearance', 'appearance'],
  ['Status', 'smile'], ['Connected accounts', 'connections'], ['Your computers', 'computer'],
  ['Saved keys', 'lock'], ['Usage', 'credits'], ['Security', 'security'],
]

const pages = (prefix: string, entries: Array<[string, IconName]>, current?: string): SidebarMenuItem[] =>
  entries.map(([label, icon]) => link(`${prefix}-${label}`, label, icon, {
    selection: label === current ? 'current' : undefined,
  }))

const admin = (): SidebarMenuModel => ({
  frame: 'aside',
  groups: [
    {
      header: { label: 'Agents' },
      id: 'agents',
      items: ready([
        link('agents', 'Agents', 'person'), link('apps', 'Apps', 'apps'),
        link('computers', 'Computers', 'computer'),
        link('automations', 'Automations', 'automations', { badge: { count: 2, label: '2 failed runs' } }),
      ]),
    },
    { header: { label: 'Personal' }, id: 'personal', items: ready(pages('personal', PERSONAL)) },
    {
      header: { label: 'Organisation' },
      id: 'organisation',
      items: ready(pages('organisation', [
        ['Overview', 'checklist'], ['People', 'users'], ['Teams', 'team'], ['AI models', 'aiModels'],
        ['Company connections', 'connections'], ['Keys', 'lock'], ['Usage and limits', 'barChart'],
        ['Credits and billing', 'credits'], ['Security', 'security'],
      ], 'People')),
    },
    { header: { label: 'Advanced' }, id: 'advanced', items: ready(pages('advanced', [['Tool registry', 'tools']])) },
  ],
  id: 'admin',
  label: 'Admin',
})

const settings = (): SidebarMenuModel => ({
  frame: 'aside',
  groups: [{
    header: { collapsible: false, label: 'Your settings' },
    id: 'settings',
    items: ready(pages('settings', PERSONAL, 'Profile')),
  }],
  id: 'settings',
  label: 'Your settings',
})

const clients = (): SidebarMenuModel => ({
  frame: 'aside',
  groups: [{
    header: { collapsible: false, label: 'Clients' },
    id: 'clients',
    items: ready([
      link('dashboard', 'Dashboard', 'dashboard'),
      link('inbox', 'Inbox', 'inbox', {
        children: ready([
          link('all', 'All', 'conversations', { count: count(7) }),
          link('mine', 'Mine', 'person', { count: count(3), selection: 'current' }),
          link('unassigned', 'Unassigned', 'unassigned', { count: count(3) }),
          { id: 'teams', kind: 'heading', label: 'Teams' },
          link('product', 'Product', 'team', { count: count(7) }),
          link('billing', 'Billing', 'team', { count: count(2) }),
          { id: 'accounts', kind: 'heading', label: 'Accounts' },
          link('support', 'Support', 'mail'),
          link('sales', 'Sales line', 'message'),
          link('mailboxes', 'Mailboxes', 'mailboxes'),
        ]),
        count: count(7), expansion: { expanded: true, mode: 'controlled' }, selection: 'ancestor',
      }),
      link('contacts', 'Contacts', 'contacts'),
      link('clients-settings', 'Settings', 'settings', {
        children: ready([
          link('saved-replies', 'Saved replies', 'savedReplies'),
          link('customer-records', 'Customer records', 'database'),
        ]),
        expansion: { mode: 'open' },
      }),
    ]),
  }],
  id: 'clients',
  label: 'Clients',
})

const opens = (name: string, expanded: boolean) => ({
  expanded,
  labels: { collapse: `Collapse ${name}`, expand: `Expand ${name}` },
  mode: 'controlled' as const,
  onToggle: nothing,
})

const documents = ({ picture }: MenuSizes): SidebarMenuModel => ({
  frame: 'pane',
  groups: [
    {
      id: 'top',
      items: ready([
        row('latest', 'Latest', { emphasis: 'strong', leading: { icon: 'history' } }),
        row('shared', 'Shared with me', { emphasis: 'strong', leading: { icon: 'share' } }),
        row('my-documents', 'My Documents', {
          children: ready([
            row('contracts', 'Contracts', {
              children: ready([row('2026', '2026', {
                children: ready([
                  row('rates', 'Rates', { leading: { icon: 'spreadsheet' } }),
                  row('supplier', 'Supplier agreement', { leading: { icon: 'fileText' }, selection: 'current' }),
                ]),
                emphasis: 'strong', expansion: toggle('2026'), leading: { icon: 'folder' },
              })]),
              emphasis: 'strong', expansion: toggle('Contracts'), leading: { icon: 'folder' },
            }),
            row('diagram', 'diagram.png', { leading: { icon: 'fileImage' } }),
            row('notes', 'Notes', {
              leading: { icon: 'fileText' },
              trailing: <Pill radius="chip" size="sm" tone="warning" uppercase={false}>Draft</Pill>,
            }),
          ]),
          emphasis: 'strong', expansion: opens('My Documents', true), leading: { icon: 'home' },
          selection: 'ancestor',
        }),
      ]),
    },
    {
      header: { label: 'Projects' },
      id: 'projects',
      items: ready(['Delivery', 'Research'].map((name) => row(`space-${name}`, name, {
        children: ready([]), emphasis: 'strong', expansion: opens(name, false),
        leading: project(null, picture),
      }))),
    },
    {
      id: 'agents',
      items: ready([row('agents', 'Agents', {
        children: ready([]), emphasis: 'strong', expansion: opens('Agents', false), leading: { icon: 'bot' },
      })]),
    },
    {
      header: { label: 'Spaces' },
      id: 'spaces',
      items: ready([row('handbook', 'Handbook', {
        children: ready([]), emphasis: 'strong', expansion: opens('Handbook', false), leading: { icon: 'layers' },
      })]),
    },
  ],
  id: 'documents',
  label: 'Documents',
})

/** Each menu, under the name `admin/e2e/sidebar-menus` gives the state it mirrors. */
export const MENUS: ReadonlyArray<{
  /** What starts open. Everything else starts as its menu starts it today. */
  open: string[]
  model: (sizes: MenuSizes) => SidebarMenuModel
  state: string
}> = [
  { model: channels, open: ['delivery', 'website', 'cto'], state: 'channels-project-channel' },
  { model: projects, open: ['delivery', 'boards'], state: 'projects-second-board' },
  { model: admin, open: [], state: 'admin-people' },
  { model: settings, open: [], state: 'settings-profile' },
  { model: clients, open: [], state: 'clients-inbox-mine' },
  { model: documents, open: ['contracts', '2026'], state: 'documents-nested-document' },
]

/** Groups that start closed. */
export const CLOSED_GROUPS = ['group:advanced']
