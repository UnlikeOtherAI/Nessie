// Every mark the menus draw, from the library, under the name a menu asks
// for it by and beside what it is used for.
//
// A provider's or a network's own mark (Google, WhatsApp) and a board's emoji
// are identity, not marks of the library, and are not shown here; the
// sidebar-menus pictures show those in place.
import { createRoot } from 'react-dom/client'

import { Icon, type IconName, type IconSize } from '../../src/components/primitives/icons'
import { ADMIN_NAV } from '../../src/layouts/admin-shell/admin-nav-items'
import { PROJECT_SECTION_ICONS } from '../../src/layouts/admin-shell/projects-menu/project-section-items'
import { SETTINGS_NAV } from '../../src/layouts/admin-shell/settings-nav-items'
import '../../src/styles.css'

type Mark = {
  filled?: boolean
  name: IconName
  size?: IconSize
  usedFor: string
}

type Leading = (typeof ADMIN_NAV)[number]['items'][number]['leading']

const named = (leading: Leading): IconName | null =>
  (typeof leading === 'object' && leading !== null && 'icon' in leading
    && typeof leading.icon === 'string' ? leading.icon as IconName : null)

/** A table's pages by the mark each names, in the table's own order. */
const pages = (entries: ReadonlyArray<{ label: string; leading: Leading }>, where: string): Mark[] =>
  entries.flatMap(({ label, leading }) => {
    const name = named(leading)
    return name ? [{ name, usedFor: `${where} › ${label}` }] : []
  })

const CONTROLS: Mark[] = [
  { name: 'chevronDown', size: 'xs', usedFor: 'Open and close' },
  { name: 'plus', size: 'sm', usedFor: 'A section’s add' },
  { name: 'ellipsis', usedFor: 'A row’s menu' },
  { name: 'star', size: 'sm', usedFor: 'Star, off' },
  { filled: true, name: 'star', size: 'sm', usedFor: 'Star, on' },
  { name: 'channel', usedFor: 'A channel' },
  { name: 'lock', usedFor: 'A locked channel' },
  { name: 'refresh', usedFor: 'Admin › Full refresh, in the native shell' },
]

const CLIENTS: Mark[] = [
  { name: 'dashboard', usedFor: 'Clients › Dashboard' },
  { name: 'inbox', usedFor: 'Clients › Inbox' },
  { name: 'conversations', usedFor: 'Clients › All' },
  { name: 'person', usedFor: 'Clients › Mine' },
  { name: 'unassigned', usedFor: 'Clients › Unassigned' },
  { name: 'team', usedFor: 'Clients › a team' },
  { name: 'mail', usedFor: 'Clients › an email account' },
  { name: 'mailboxes', usedFor: 'Clients › Mailboxes' },
  { name: 'contacts', usedFor: 'Clients › Contacts' },
  { name: 'settings', usedFor: 'Clients › Settings' },
  { name: 'savedReplies', usedFor: 'Clients › Saved replies' },
  { name: 'database', usedFor: 'Clients › Customer records' },
]

const GROUPS: ReadonlyArray<{ marks: Mark[]; title: string }> = [
  { marks: CONTROLS, title: 'Controls' },
  ...ADMIN_NAV.flatMap((group) => {
    const marks = pages(group.items.filter((item) => item.scopeHint !== 'personal'), 'Admin')
    return marks.length > 0 ? [{ marks, title: `Admin › ${group.heading}` }] : []
  }),
  {
    marks: pages(SETTINGS_NAV.map((item) => ({ label: item.labelKey, leading: item.leading })), 'Your settings'),
    title: 'Your settings',
  },
  { marks: CLIENTS, title: 'Clients' },
  {
    marks: Object.entries(PROJECT_SECTION_ICONS)
      .map(([section, name]) => ({ name, usedFor: `A project › ${section}` })),
    title: 'A project’s sections',
  },
]

const COLUMNS = { gridTemplateColumns: '320px 160px 150px' }

const Sheet = () => (
  <aside className="min-h-screen bg-[color:var(--sb)] p-8 text-[color:var(--tx2)]">
    {GROUPS.map((group) => (
      <section className="mb-10" data-group={group.title} key={group.title}>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
          {group.title}
        </h2>
        <div
          className="grid items-center gap-x-10 border-b border-[color:var(--sep)] pb-2 text-xs text-[color:var(--tx3)]"
          style={COLUMNS}
        >
          <span>Used for</span><span>Name</span><span>Mark</span>
        </div>
        {group.marks.map((mark) => (
          <div
            className="grid items-center gap-x-10 border-b border-[color:var(--sep)] text-sm"
            data-mark={mark.name}
            key={`${mark.usedFor}:${mark.name}`}
            style={COLUMNS}
          >
            <span>{mark.usedFor}</span>
            <code className="text-xs text-[color:var(--tx3)]">{mark.name}</code>
            {/* The mark at the size it is drawn, and again three times over to be looked at. */}
            <span className="flex items-center gap-6" data-library>
              <span className="flex h-5 w-5 items-center justify-center" data-drawn>
                <Icon filled={mark.filled} name={mark.name} size={mark.size} />
              </span>
              <span className="flex h-16 w-16 items-center justify-center">
                <span className="flex h-5 w-5 items-center justify-center" style={{ transform: 'scale(3)' }}>
                  <Icon filled={mark.filled} name={mark.name} size={mark.size} />
                </span>
              </span>
            </span>
          </div>
        ))}
      </section>
    ))}
  </aside>
)

createRoot(document.getElementById('root') as HTMLElement).render(<Sheet />)
