// The surface registry: one declarative table that classifies every route in
// `admin/src/router.tsx`. It is the single source of truth for what kind of
// screen a route is, which section owns it, how deep it sits in that
// section's stack, which screens are the *same* screen (so a sibling swap
// never animates), and which screen a route's Back returns to.
//
// It is **total**. There is no catch-all row and no fallback classification:
// a path either matches a row here or it is one of the handful of screens
// that live outside the navigation stack (`OUTSIDE_STACK_PATHS`). That
// totality is enforced twice — `admin/test/navigation-surfaces-total.test.ts`
// and `scripts/lint-navigation-surfaces.mjs` both read `router.tsx` and
// assert every path it declares resolves here. Adding a route without adding
// its row fails the lint, which is the point: the old `admin:detail`
// catch-all silently flattened the whole Agents and Settings families onto
// one screen, so none of their pushes animated and none of their Backs knew
// where to return.
//
// The page-type vocabulary a row is written in lives beside this table, in
// `page-types.ts`. Rulebook: `docs/navigation/overview.md`. Plan: step 3 of
// `docs/done/2026-09-01-navigation-motion-system.md` (§4.1).

import type { Surface, SurfaceIntent } from './page-types'
import { createAdminOrganizationSurfaces } from './admin-organization-surfaces'
import { createAdminSurfaces } from './admin-surfaces'
import { createConnectedMailSurfaces } from './connected-mail-surfaces'
import { createAdminPersonalSettingsSurfaces, createSettingsSurfaces } from './settings-surfaces'
import {
  toChannels,
  toKnowledge,
  toProjects,
} from './surface-parents'


// Strip query/hash and trailing slashes so route-family checks compare the
// semantic pathname only: `/channels?filter=unread` is the Channels root.
export const normalizeNavigationPathname = (pathname: string): string => {
  const normalized = (pathname.split(/[?#]/, 1)[0] ?? '/').replace(/\/+$/, '')
  return normalized || '/'
}

export const CHANNELS_ROOT = '/channels'
const PROJECTS_ROOT = '/projects'
const KNOWLEDGE_ROOT = '/knowledge-base'
const ADMIN_ROOT = '/admin'
const COMMS_ROOT = '/comms'
const COMMS_INBOX = '/comms/inbox'
// Your settings keeps the Admin section id but has a root of its own
// (`settings-surfaces.ts` says why).
const SETTINGS_ROOT = '/settings'
const SEARCH_ROOT = '/search'

// A route that only forwards to another one. It renders no screen, so it
// declares nothing but its section — enough for the tab bar to stay lit for
// the frame it exists.
// Takes a named row rather than positional arguments so every `pattern:` in
// this file reads the same way — the totality lint extracts them textually.
const redirect = (row: Pick<Surface, 'pattern' | 'root' | 'section'>): Surface => ({
  depth: 0,
  ...row,
  type: 'redirect',
})

// First match wins, so the order inside each section is specific → generic.
// The knowledge team is one component parameterised by scope (the
// section and a project's Docs tab), so its intent is one object too:
// `?spaceId=&pageId=` opens a document from an approval, a search result or
// a research run, and `?view=` is the view-mode strip.
const KNOWLEDGE_INTENT: SurfaceIntent = {
  consume: ['spaceId', 'pageId'],
  // `view` is the Finder's columns/list strip, `sort` its ordering and
  // `folder` the deepest open folder — all three are linkable state the screen
  // currently shows, written with `replace` rather than as history entries.
  state: ['view', 'sort', 'folder'],
}

/**
 * A product's Documents view reads the knowledge intents plus `?research=`,
 * the DeepWater brief Knowledge › Research shows over itself — linkable state,
 * not an instruction, so a reload lands on the same brief.
 */
const KNOWLEDGE_VIEW_INTENT: SurfaceIntent = {
  consume: KNOWLEDGE_INTENT.consume,
  state: [...KNOWLEDGE_INTENT.state ?? [], 'research'],
}

/**
 * The project tab host consumes the knowledge intents its Docs section reads,
 * plus two doorways into its Settings section: `connect` (the app page's
 * hand-off to Connected tools) and `create=board` (New board, which Settings ›
 * Boards opens).
 */
const PROJECT_INTENT: SurfaceIntent = {
  consume: [...KNOWLEDGE_INTENT.consume ?? [], 'connect', 'create'],
  state: [...KNOWLEDGE_INTENT.state ?? [], 'board', 'section', 'source', 'task'],
}

export const SURFACES: Surface[] = [
  // ── Redirects ────────────────────────────────────────────────────────────
  // The landing route only: it resolves a notification or billing return, or
  // forwards to Channels. Retired addresses are deleted, never forwarded.
  redirect({ pattern: /^\/$/, root: CHANNELS_ROOT, section: 'channels' }),

  // ── Connected mail ───────────────────────────────────────────────────────
  ...createConnectedMailSurfaces(COMMS_ROOT),

  // ── Clients ──────────────────────────────────────────────────────────────
  {
    depth: 2, identityOf: (match) => `comms-business:${match[1]}:${match[2]}:${match[3]}`,
    keyScope: () => 'comms-business', parent: 'origin',
    parentOf: () => ({ label: 'Back to Businesses', pathname: '/comms/businesses' }),
    pattern: /^\/comms\/businesses\/([^/]+)\/([^/]+)\/([^/]+)$/,
    root: COMMS_ROOT, section: 'comms', type: 'detail',
  },
  {
    depth: 2, identityOf: (match) => `comms-fields:${match[1]}`, keyScope: () => 'comms-fields', parent: 'origin',
    parentOf: (match) => match[1] === 'businesses'
      ? { label: 'Back to Businesses', pathname: '/comms/businesses' }
      : { label: 'Back to Contacts', pathname: '/comms/customers' },
    pattern: /^\/comms\/fields\/([^/]+)$/,
    intent: { state: ['team'] }, root: COMMS_ROOT, section: 'comms', type: 'detail',
  },
  {
    depth: 1, identityOf: () => 'comms-businesses', keyScope: () => 'comms-businesses',
    parent: 'origin', parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/comms\/businesses$/, intent: { state: ['team', 'q', 'cursor', 'page', 'direction', 'trail', 'limit'] },
    root: COMMS_ROOT, section: 'comms', type: 'detail',
  },
  {
    // A CRM record no contact is linked to, opened from a lifecycle stage.
    depth: 2,
    identityOf: (match) => `comms-customer:${match[1]}:${match[2]}:${match[3]}`,
    keyScope: () => 'comms-customer',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Contacts', pathname: '/comms/customers' }),
    pattern: /^\/comms\/customers\/([^/]+)\/([^/]+)\/([^/]+)$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    // One contact: its section tab, and the merge review, Merge into… picker
    // and record link it opens over itself (contact-identities/surfaces.md §5).
    depth: 2,
    identityOf: (match) => `comms-contact:${match[1]}`,
    intent: { state: ['section', 'review', 'link'] },
    keyScope: () => 'comms-contact',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Contacts', pathname: '/comms/customers' }),
    pattern: /^\/comms\/customers\/([^/]+)$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    // Contacts: its view, the suggestions' status, a lifecycle stage and its
    // team, an account, search, sort, the shared pager's cursor walk and page
    // size, and a suggestion under review.
    depth: 1,
    intent: {
      state: [
        'view', 'status', 'stage', 'team', 'endpoint', 'q', 'sort',
        'cursor', 'direction', 'page', 'trail', 'limit', 'review',
      ],
    },
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/comms\/customers$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    depth: 2,
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/crm-settings$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    depth: 2,
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/saved-replies$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    depth: 3,
    identityOf: (match) => `comms-client:${match[1]}`,
    intent: { state: ['view', 'state', 'endpoint', 'team', 'assignee', 'contact', 'search', 'review', 'link'] },
    keyScope: () => 'comms-client',
    parentOf: (match) => ({ label: 'Back to Conversation', pathname: `/comms/conversations/${match[1]}` }),
    pattern: /^\/comms\/conversations\/([^/]+)\/client$/,
    root: COMMS_ROOT,
    section: 'comms',
    splitInline: true,
    type: 'nested',
    fillsViewport: true,
  },
  {
    // Connecting Facebook & Instagram returns here from Facebook's sign-in.
    // The attempt's id stays in the address so a reload finds it; this row
    // must precede `/comms/accounts/:id`, which would otherwise match it.
    depth: 2,
    intent: { state: ['session'] },
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/accounts\/connect$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'flow',
    fillsViewport: true,
  },
  {
    depth: 2,
    identityOf: (match) => `comms-account:${match[1]}`,
    keyScope: () => 'comms-account',
    parentOf: () => ({ label: 'Back to Channels', pathname: '/comms/accounts' }),
    pattern: /^\/comms\/accounts\/([^/]+)$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
    fillsViewport: true,
  },
  {
    depth: 1,
    intent: { state: ['cursor', 'direction', 'page', 'pageSize'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/comms\/accounts$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
    fillsViewport: true,
  },
  {
    // The Inbox page draws the open conversation beside its list, so on split
    // it is the Inbox's own screen; a phone pushes it over the list. It is
    // opened from the Inbox and from the Dashboard's Inbox card, so Back
    // returns to whichever did — with that screen's filters, tab and page,
    // which live in its URL — and to the Inbox on a cold link.
    depth: 2,
    identityOf: (match) => `comms-conversation:${match[1]}`,
    intent: { state: ['view', 'state', 'endpoint', 'team', 'assignee', 'contact', 'search', 'review', 'link'] },
    keyScope: () => 'comms-conversation',
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Inbox', pathname: COMMS_INBOX }),
    pattern: /^\/comms\/conversations\/([^/]+)$/,
    root: COMMS_ROOT,
    section: 'comms',
    splitInline: true,
    type: 'nested',
    fillsViewport: true,
  },
  {
    // The Clients home: queue, team and trend cards over one team selection.
    depth: 1,
    intent: {
      state: ['team', 'range', 'tab', 'inboxPage', 'memberTeam', 'memberStatus', 'memberPage', 'suggestionPage', 'review'],
    },
    parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/comms\/dashboard$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    depth: 1,
    intent: { state: ['view', 'state', 'endpoint', 'team', 'assignee', 'contact', 'search'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/comms\/inbox$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
    fillsViewport: true,
  },
  {
    // A list root, like Admin: the Clients menu is the page on a phone, and a
    // wider layout pins it beside the Dashboard the route forwards to.

    contextualList: true,
    depth: 0,
    pattern: /^\/comms$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'root',
  },

  // ── Channels ─────────────────────────────────────────────────────────────
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/channels$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'root',
  },
  {
    // Compose is a Flow over the Channels root, not a conversation: it keeps
    // its own identity so switching from a conversation to it swaps in place,
    // while opening it from the root pushes. Listed before the conversation
    // row, which would otherwise swallow `/channels/new` as a channel id.
    depth: 1,
    identityOf: () => 'compose',
    keyScope: () => 'compose',
    parentOf: toChannels,
    pattern: /^\/channels\/new$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'flow',
  },
  {
    // Adding people is a screen over Details › People, and Back returns there.
    depth: 3,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to People',
      pathname: `/channels/${match[1]}/info/members`,
    }),
    pattern: /^\/channels\/([^/]+)\/info\/members\/add$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // A conversation's Details. `/info` holds its sections under `?section=`
    // and `/info/members` is its People section, so the two are one screen at
    // one depth: switching between them replaces the entry and never slides,
    // and Back from either leaves Details for the conversation. On `split`
    // the conversation's page draws Details itself, as a sheet over it.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    intent: { state: ['section', 'tab'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/info(?:\/members)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // An agent tool is a full phone screen over its conversation, exactly as a
    // reply thread is, and closes back to the same place.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/tools\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // A reply thread is a full phone screen over its conversation, so the
    // retained conversation slides back into view when it closes.
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    // A research brief opened from the reply thread (or its conversation) shows over it.
    intent: { state: ['research'] },
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/replies\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // One conversation with the room's agent — a second thread in the same
    // channel (docs/plans/2026-09-08-agent-conversations.md). It is a pushed
    // detail under the room on `single`, so Back returns to the room's General
    // thread rather than to the Channels root; on `split` the page swaps the
    // feed in place, which is what `splitInline` says.
    depth: 2,
    fillsViewport: true,
    identityOf: (match) => `channel:${match[1]}`,
    // A research brief opened from this conversation shows over it.
    intent: { state: ['research'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({
      label: 'Back to conversation',
      pathname: `/channels/${match[1]}`,
    }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    // The conversation. Its Messages / Files / Automations / Agents strip is
    // component state, not routes, so there is nothing to classify beneath it.
    // It fills the viewport: a fixed header and bottom-anchored composer with a
    // scrolling feed between them, so on `single` its page shell must be a
    // non-scrolling flex column rather than the block scroller (see
    // `fillsViewport`).
    depth: 1,
    fillsViewport: true,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    intent: {
      consume: ['messageId', 'incomingCall', 'acceptCall'],
      state: ['tab', 'research'],
    },
    parentOf: toChannels,
    pattern: /^\/channels\/([^/]+)(?:\/.*)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    // The Threads inbox and the unread list are Channels-section lists, one
    // step in from the root — not tab roots of their own. The inbox shows a
    // research brief over itself (its cards and composers open one there).
    depth: 1,
    intent: { state: ['research'] },
    parentOf: toChannels,
    pattern: /^\/threads$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    depth: 1,
    parentOf: toChannels,
    pattern: /^\/unread-messages$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },

  // ── Projects ─────────────────────────────────────────────────────────────
  {
    contextualList: true,
    depth: 0,
    pattern: /^\/projects$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'root',
  },
  {
    // Every project in the organisation, including ones the viewer is not in
    // (name, description and members only). Before the project rows below,
    // which would otherwise read `directory` as a project id.
    depth: 1,
    parentOf: toProjects,
    pattern: /^\/projects\/directory$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'detail',
  },
  {
    // One board's settings. Reached from Settings › Boards, from the board's
    // own Configure menu and from a board just created, so Back returns to
    // whichever the reader came from; a cold link falls back to the project's
    // Settings (a parent cannot name a section, so it lands on General).
    depth: 2,
    identityOf: (match) => `project-board-settings:${match[1]}:${match[2]}`,
    intent: { state: ['tab'] },
    keyScope: () => 'project-board-settings',
    parent: 'origin',
    parentOf: (match) => ({
      label: 'Back to Settings',
      pathname: `/projects/${match[1]}/settings`,
    }),
    pattern: /^\/projects\/([^/]+)\/boards\/([^/]+)\/settings$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'nested',
  },
  {
    // The board owns its viewport and its own two-axis scrolling. Keep the
    // project identity stable while making the phone shell a bounded flex
    // surface, so dense columns scroll inside the board instead of extending
    // the document below the visible viewport.
    depth: 1,
    fillsViewport: true,
    identityOf: (match) => `project:${match[1]}`,
    keyScope: () => 'project',
    intent: PROJECT_INTENT,
    parentOf: toProjects,
    // `directory` is the organisation-wide project list above, never an id.
    pattern: /^\/projects\/(?!directory(?:\/|$))([^/]+)(?:\/board)?$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'tabHost',
  },
  {
    // The remaining project sections share that identity but use the normal
    // document scroller for their form and detail content.
    depth: 1,
    identityOf: (match) => `project:${match[1]}`,
    keyScope: () => 'project',
    intent: PROJECT_INTENT,
    parentOf: toProjects,
    pattern: /^\/projects\/([^/]+)\/(?:backlog|insights|docs|dashboards|settings)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'tabHost',
  },
  {
    // One dashboard, full screen. Reached from the project's Dashboards list
    // and from the live tiles on its Overview, so Back returns to whichever
    // the reader came from and names the list only on a cold deep link.
    depth: 2,
    identityOf: (match) => `dashboard:${match[2]}`,
    keyScope: (identity) => identity,
    parent: 'origin',
    parentOf: (match) => ({
      label: 'Back to Dashboards',
      pathname: `/projects/${match[1]}/dashboards`,
    }),
    pattern: /^\/projects\/([^/]+)\/dashboards\/([^/]+)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'nested',
  },

  // ── Knowledge ────────────────────────────────────────────────────────────
  {
    // No `contextualList`: the Knowledge section no longer has a secondary
    // sidebar, so on a phone the root screen is the outlet — the Finder's own
    // root column — exactly as `/dashboards` and `/search` already work.
    depth: 0,
    intent: KNOWLEDGE_INTENT,
    pattern: /^\/knowledge-base$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'root',
  },
  {
    // Latest and Shared with me are listings the server computes, so they are
    // routes of their own rather than a selection inside the root: a surface
    // reached by leaving another screen has to be a route, or its state dies
    // with the popped layer.
    depth: 1,
    identityOf: () => 'virtual:latest',
    intent: KNOWLEDGE_INTENT,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/latest$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'detail',
  },
  {
    depth: 1,
    identityOf: () => 'virtual:shared',
    intent: KNOWLEDGE_INTENT,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/shared-with-me$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'detail',
  },
  {
    depth: 1,
    identityOf: () => 'virtual:agents',
    intent: KNOWLEDGE_INTENT,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/agents$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `agent-documents:${match[1]}`,
    keyScope: () => 'agent-documents',
    intent: KNOWLEDGE_INTENT,
    parentOf: () => ({
      label: 'Back to Agents',
      pathname: '/knowledge-base/agents',
    }),
    pattern: /^\/knowledge-base\/agents\/([^/]+)$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'nested',
  },
  {
    // A Knowledge space keeps one screen identity across spaces: the mounted
    // team swaps its selection rather than remounting the route page.
    depth: 1,
    identityOf: () => 'space',
    keyScope: () => 'space',
    intent: KNOWLEDGE_INTENT,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/spaces\/([^/]+)$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'detail',
  },
  {
    depth: 1,
    identityOf: (match) => `view:${match[1]}`,
    keyScope: (identity) => identity,
    intent: KNOWLEDGE_VIEW_INTENT,
    parentOf: toKnowledge,
    pattern: /^\/knowledge-base\/views\/([^/]+)$/,
    root: KNOWLEDGE_ROOT,
    section: 'knowledge',
    type: 'detail',
  },

  // ── Admin ────────────────────────────────────────────────────────────────
  ...createAdminSurfaces(ADMIN_ROOT),
  ...createAdminOrganizationSurfaces(ADMIN_ROOT),

  // ── Your settings ────────────────────────────────────────────────────────
  ...createSettingsSurfaces(SETTINGS_ROOT),
  ...createAdminPersonalSettingsSurfaces(ADMIN_ROOT),

  // ── Search ───────────────────────────────────────────────────────────────
  {
    // Its own section so its full-page outlet never animates as a Channels
    // transition. It renders the outlet, not a contextual list.
    depth: 0,
    intent: { state: ['query', 'mode'] },
    pattern: /^\/search$/,
    root: SEARCH_ROOT,
    section: 'search',
    type: 'root',
  },
]

// The screens that are deliberately outside the navigation stack (plan §5,
// "Outside"): unauthenticated entry points, the not-found catch-all, and the
// desktop shell's one-document window. They render without the shell, so they
// have no section, no depth and no Back. The totality gate reads this list
// rather than keeping its own copy.
//
// The document window is outside for the same structural reason the others
// are, not as an exemption: it is a whole OS window holding one document, so
// there is no stack to push onto, no tab bar to light and nowhere for a Back
// to return to. Its in-shell twin — the same document opened into the pane —
// is the Knowledge row below, and that one is fully classified.
export const OUTSIDE_STACK_PATHS = [
  '/bootstrap',
  '/documents/:spaceId/:pageId',
  '/login',
  '/login/completing',
  '*',
]

export type SurfaceMatch = {
  match: RegExpMatchArray
  surface: Surface
}

export const matchSurface = (pathname: string): SurfaceMatch | null => {
  const normalized = normalizeNavigationPathname(pathname)
  for (const surface of SURFACES) {
    const match = normalized.match(surface.pattern)
    if (match) return { match, surface }
  }
  return null
}
