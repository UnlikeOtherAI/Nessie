// Every mark the menus draw, as it is drawn today beside the library's
// drawing under the name that will replace it. The left column is the real
// thing — the same exports and components the menus render — so the sheet
// cannot drift from what is on screen.
//
// A mark a menu declares inside its own file (the row menu's three dots, the
// Documents tree's file glyphs) cannot be imported and is not shown here; the
// sidebar-menus pictures show those in place.
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'

import { ChannelGlyph } from '../../src/components/shared/RoomVisibilityGlyph'
import { Icon, type IconName, type IconSize } from '../../src/components/primitives/icons'
import { SidebarTreeChevron } from '../../src/components/primitives/SidebarTree'
import * as nav from '../../src/layouts/admin-shell/nav-icons'
import { SidebarPlusIcon } from '../../src/layouts/admin-shell/SidebarPlusIcon'
import { channelHashClassName } from '../../src/layouts/admin-shell/SidebarRow'
import { projectSections } from '../../src/navigation/project-sections'
import '../../src/styles.css'

type Mark = {
  filled?: boolean
  name: IconName
  now: ReactNode
  size?: IconSize
  usedFor: string
}

const destination = (usedFor: string, now: ReactNode, name: IconName): Mark => ({ name, now, usedFor })

const DESTINATIONS: Mark[] = [
  destination('Agents, Profile, Mine', nav.personIcon, 'person'),
  destination('People', nav.peopleIcon, 'users'),
  destination('Teams, a Clients team', nav.teamsIcon, 'team'),
  destination('Organisation', nav.organizationIcon, 'organisation'),
  destination('Overview', nav.overviewIcon, 'checklist'),
  destination('AI models', nav.modelsIcon, 'aiModels'),
  destination('Keys, Saved keys', nav.keyIcon, 'lock'),
  destination('Company connections, Connected accounts', nav.connectionsIcon, 'connections'),
  destination('Computers, Your computers', nav.computerIcon, 'computer'),
  destination('Apps', nav.appsIcon, 'apps'),
  destination('Automations', nav.automationsIcon, 'automations'),
  destination('Usage and limits', nav.usageIcon, 'barChart'),
  destination('Credits and billing, Usage', nav.creditsIcon, 'credits'),
  destination('Security', nav.shieldIcon, 'security'),
  destination('Tool registry', nav.toolIcon, 'tools'),
  destination('Access rules', nav.rulesIcon, 'accessRules'),
  destination('Model pricing', nav.pricingIcon, 'pricing'),
  destination('Telemetry', nav.telemetryIcon, 'telemetry'),
  destination('Announcements', nav.announcementsIcon, 'announcements'),
  destination('System health', nav.healthIcon, 'health'),
  destination('Mobile push setup', nav.pushIcon, 'mobilePush'),
  destination('Session debug', nav.debugIcon, 'debug'),
  destination('Notifications', nav.bellIcon, 'notifications'),
  destination('Appearance', nav.paletteIcon, 'appearance'),
  destination('Status', nav.statusIcon, 'smile'),
  destination('Clients › Dashboard', nav.dashboardIcon, 'dashboard'),
  destination('Clients › Inbox', nav.inboxIcon, 'inbox'),
  destination('Clients › All', nav.allConversationsIcon, 'conversations'),
  destination('Clients › Unassigned', nav.unassignedIcon, 'unassigned'),
  destination('Clients › Mailboxes', nav.mailboxesIcon, 'mailboxes'),
  destination('Clients › Saved replies', nav.savedRepliesIcon, 'savedReplies'),
  destination('Clients › Customer records', nav.customerRecordsIcon, 'database'),
  destination('Clients › Contacts', nav.contactsIcon, 'contacts'),
  destination('Clients › Settings', nav.settingsIcon, 'settings'),
]

const SECTION_NAMES: Record<string, IconName> = {
  overview: 'gauge', board: 'columns', backlog: 'checklist', insights: 'barChart',
  docs: 'book', dashboards: 'pieChart', settings: 'settings',
}

const SECTIONS: Mark[] = projectSections({ isScrum: true, projectId: 'project' }).map((section) => {
  const Drawing = section.icon
  return {
    name: SECTION_NAMES[section.id] ?? 'settings',
    now: <Drawing aria-hidden="true" className="h-4 w-4" strokeWidth={1.8} />,
    usedFor: `A project › ${section.label}`,
  }
})

const CONTROLS: Mark[] = [
  { name: 'chevronDown', now: <SidebarTreeChevron expanded />, size: 'xs', usedFor: 'Open and close' },
  {
    name: 'plus',
    now: <span className="flex h-3.5 w-3.5"><SidebarPlusIcon /></span>,
    size: 'sm',
    usedFor: 'A section’s add',
  },
  { name: 'ellipsis', now: <span className="text-lg leading-none">⋯</span>, usedFor: 'A row’s menu' },
  { name: 'star', now: <span className="text-sm leading-none">☆</span>, usedFor: 'Star, off' },
  {
    filled: true, name: 'star',
    now: <span className="text-sm leading-none text-[color:var(--warning-text)]">★</span>,
    usedFor: 'Star, on',
  },
  {
    name: 'channel',
    now: <ChannelGlyph className={channelHashClassName} visibility="public" />,
    usedFor: 'A channel',
  },
  {
    name: 'lock',
    now: <ChannelGlyph className={channelHashClassName} visibility="protected" />,
    usedFor: 'A locked channel',
  },
]

const GROUPS: ReadonlyArray<{ marks: Mark[]; title: string }> = [
  { marks: CONTROLS, title: 'Controls' },
  { marks: DESTINATIONS, title: 'Admin, Your settings and Clients' },
  { marks: SECTIONS, title: 'A project’s sections' },
]

/** The mark at the size it is drawn, and again three times over to be looked at. */
const Pair = ({ children }: { children: ReactNode }) => (
  <span className="flex items-center gap-6">
    <span className="flex h-5 w-5 items-center justify-center" data-drawn>{children}</span>
    <span className="flex h-16 w-16 items-center justify-center">
      <span className="flex h-5 w-5 items-center justify-center" style={{ transform: 'scale(3)' }}>
        {children}
      </span>
    </span>
  </span>
)

const Sheet = () => (
  <aside className="min-h-screen bg-[color:var(--sb)] p-8 text-[color:var(--tx2)]">
    {GROUPS.map((group) => (
      <section className="mb-10" data-group={group.title} key={group.title}>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-[color:var(--tx3)]">
          {group.title}
        </h2>
        <div
          className="grid items-center gap-x-10 border-b border-[color:var(--sep)] pb-2 text-xs text-[color:var(--tx3)]"
          style={{ gridTemplateColumns: '280px 140px 150px 150px' }}
        >
          <span>Used for</span><span>Name</span><span>Now</span><span>Library</span>
        </div>
        {group.marks.map((mark) => (
          <div
            className="grid items-center gap-x-10 border-b border-[color:var(--sep)] text-sm"
            data-mark={mark.name}
            key={`${mark.usedFor}:${mark.name}`}
            style={{ gridTemplateColumns: '280px 140px 150px 150px' }}
          >
            <span>{mark.usedFor}</span>
            <code className="text-xs text-[color:var(--tx3)]">{mark.name}</code>
            <span data-now><Pair>{mark.now}</Pair></span>
            <span data-library>
              <Pair><Icon filled={mark.filled} name={mark.name} size={mark.size} /></Pair>
            </span>
          </div>
        ))}
      </section>
    ))}
  </aside>
)

createRoot(document.getElementById('root') as HTMLElement).render(<Sheet />)
