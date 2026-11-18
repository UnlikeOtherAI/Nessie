import type { ReactNode } from 'react';
import { matchSurface } from './surfaces';
import { CircleDollarSign } from 'lucide-react';
import type { FamilySurfaceSection } from './family-sections';

// Your settings — the pages about the person reading them, reached from the
// avatar menu rather than the rail. No rail item is active there: the sidebar
// column shows the Your settings list instead of a section's.
export const SETTINGS_ROUTE_PREFIXES = ['/settings'];

const matchesPrefixes = (prefixes: readonly string[], pathname: string): boolean =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

// Admin membership follows the registry root, including client configuration
// under /comms. Your settings shares Admin's wire section but has its own root
// and intentionally selects no rail item.
export const matchesAdminRoute = (pathname: string): boolean =>
  matchSurface(pathname)?.surface.root === '/admin';

export const matchesSettingsRoute = (pathname: string): boolean =>
  matchesPrefixes(SETTINGS_ROUTE_PREFIXES, pathname);

export type WorkNavSectionId =
  | 'channels'
  | 'comms'
  | 'finance'
  | 'projects'
  | 'dev'
  | 'knowledge'
  | 'tables'
  | 'admin'
  | 'search';

/** A work section, or one of a family team's own (`family-sections.ts`). */
export type NavSectionId = WorkNavSectionId | FamilySurfaceSection;

export type NavItem = {
  id: NavSectionId;
  label: string;
  to: string;
  isActive: (pathname: string) => boolean;
  icon: (props: { className?: string }) => ReactNode;
};

export type NavigationItem = Omit<NavItem, 'id'> & {
  id: NavSectionId | `project:${string}`;
  section?: NavSectionId;
  project?: { avatarAttachmentId?: string | null; avatarEmoji?: string | null };
};

const svgProps = {
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth: 1.8,
  viewBox: '0 0 24 24',
};

const ChannelsIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path
      d={[
        'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8',
        'a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72',
        'C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z',
      ].join(' ')}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const FinanceIcon = ({ className }: { className?: string }) =>
  <CircleDollarSign className={className} size={20} strokeWidth={1.8} />;

const ProjectsIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path
      d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export const CommsIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path d="M4 5h16v11H9l-5 4V5z" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 9h8M8 12h5" strokeLinecap="round" />
  </svg>
);

const SearchIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.35-4.35" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// Dev: a command prompt. The section is the coding work running on the
// computers the reader can reach, and a prompt is the thing they are looking
// at when they open it.
const DevIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path d="M5 6h14a1 1 0 011 1v10a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1z"
      strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 10l2.5 2L8 14M13 14h3" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const KnowledgeIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path d="M4 19.5A2.5 2.5 0 016.5 17H20" strokeLinecap="round" strokeLinejoin="round" />
    <path
      d="M4 4.5A2.5 2.5 0 016.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

// Tables: a grid of three columns and three rows under a header band — the
// shape of the thing the section holds.
export const TablesIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <rect height="16" rx="2" width="18" x="3" y="4" />
    <path d="M3 9h18M3 13.5h18M3 17.5h18M9 9v11M15 9v11" strokeLinecap="round" />
    <path d="M3 6.5h18" strokeWidth="3.2" />
  </svg>
);

const AdminIcon = ({ className = 'h-5 w-5' }: { className?: string }) => (
  <svg className={className} {...svgProps}>
    <path
      d={[
        'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0',
        'a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37',
        'a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35',
        'a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37',
        'a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0',
        'a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37',
        'a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35',
        'a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37',
        ' .996.608 2.296.07 2.572-1.065z',
      ].join(' ')}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// The top-level sections, in display order. Drives the desktop rail, the
// mobile web tab bar, and the native tab bar / route↔tab sync.
export const NAV_ITEMS: NavItem[] = [
  {
    id: 'channels',
    label: 'Channels',
    to: '/channels',
    isActive: (pathname) => pathname.startsWith('/channels'),
    icon: ChannelsIcon,
  },
  {
    id: 'comms',
    label: 'Clients',
    to: '/comms',
    isActive: (pathname) => matchSurface(pathname)?.surface.section === 'comms',
    icon: CommsIcon,
  },
  {
    id: 'finance', label: 'Finance', to: '/finance',
    isActive: (pathname) => pathname === '/finance' || pathname.startsWith('/finance/'), icon: FinanceIcon,
  },
  {
    id: 'projects',
    label: 'Projects',
    to: '/projects',
    isActive: (pathname) => pathname.startsWith('/projects'),
    icon: ProjectsIcon,
  },
  {
    id: 'dev',
    label: 'Dev',
    to: '/dev',
    isActive: (pathname) => pathname === '/dev' || pathname.startsWith('/dev/'),
    icon: DevIcon,
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    to: '/knowledge-base',
    isActive: (pathname) => pathname.startsWith('/knowledge-base'),
    icon: KnowledgeIcon,
  },
  {
    id: 'tables',
    label: 'Tables',
    to: '/tables',
    isActive: (pathname) => pathname === '/tables' || pathname.startsWith('/tables/'),
    icon: TablesIcon,
  },
  {
    id: 'admin',
    label: 'Admin',
    to: '/admin',
    isActive: matchesAdminRoute,
    icon: AdminIcon,
  },
  {
    id: 'search',
    label: 'Search',
    to: '/search',
    isActive: (pathname) => pathname.startsWith('/search'),
    icon: SearchIcon,
  },
];

export const activeNavSection = (pathname: string): NavSectionId | null =>
  NAV_ITEMS.find((item) => item.isActive(pathname))?.id ?? null;
