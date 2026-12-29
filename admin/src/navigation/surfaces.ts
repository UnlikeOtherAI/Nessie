import { financeSurfaces } from './finance-surfaces'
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
import { createSmsSurfaces } from './sms-surfaces'
import { createEmailAddressSurfaces } from './email-address-surfaces'
import { createKnowledgeSurfaces } from './knowledge-surfaces'
import { createAdminSurfaces } from './admin-surfaces'
import { createChannelsInboxSurfaces, createConnectedMailSurfaces } from './connected-mail-surfaces'
import { createClientsSurfaces } from './clients-surfaces'
import { createDevSurfaces } from './dev-surfaces'
import { createProjectTablesSurfaces, createTablesSurfaces } from './tables-surfaces'
import { FAMILY_SURFACES } from './family-surfaces'
import { createAdminPersonalSettingsSurfaces, createSettingsSurfaces } from './settings-surfaces'
import {
  toChannels,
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
const DEV_ROOT = '/dev'
const KNOWLEDGE_ROOT = '/knowledge-base'
const ADMIN_ROOT = '/admin'
const COMMS_ROOT = '/comms'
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

/** A review page (DeepTest): its tab, which review it shows, and the filters of its findings. */
const REVIEW_INTENT: SurfaceIntent = {
  state: ['tab', 'review', 'show', 'severity', 'track', 'by', 'in', 'q'],
}

export const SURFACES: Surface[] = [
  // ── Redirects ────────────────────────────────────────────────────────────
  // The landing route only: it resolves a notification or billing return, or
  // forwards to Channels. Retired addresses are deleted, never forwarded.
  redirect({ pattern: /^\/$/, root: CHANNELS_ROOT, section: 'channels' }),

  // ── Connected mail ───────────────────────────────────────────────────────
  ...createConnectedMailSurfaces(COMMS_ROOT),

  // ── Clients ──────────────────────────────────────────────────────────────
  ...createClientsSurfaces(COMMS_ROOT, ADMIN_ROOT),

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
  ...createChannelsInboxSurfaces(CHANNELS_ROOT),
  {
    // Thread Details retain their exact conversation through tabs, reload and cold Back.
    depth: 4,
    identityOf: (match) => `channel:${match[1]}:thread:${match[2]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to People',
      pathname: `/channels/${match[1]}/threads/${match[2]}/info/members` }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/info\/members\/add$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 3,
    identityOf: (match) => `channel:${match[1]}:thread:${match[2]}`,
    intent: { state: ['section', 'tab'] },
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to conversation',
      pathname: `/channels/${match[1]}/threads/${match[2]}` }),
    pattern: /^\/channels\/([^/]+)\/threads\/([^/]+)\/info(?:\/members)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    splitInline: true,
    type: 'nested',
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
    depth: 2,
    identityOf: (match) => `channel:${match[1]}`,
    keyScope: () => 'channel',
    parentOf: (match) => ({ label: 'Back to conversation', pathname: `/channels/${match[1]}` }),
    pattern: /^\/channels\/([^/]+)\/search$/,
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
    intent: { state: ['research', 'message'] },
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
    intent: { state: ['research', 'message'] },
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
      state: ['tab', 'research', 'message'],
    },
    parentOf: toChannels,
    pattern: /^\/channels\/(?!(?:inbox|threads)(?:\/|$))([^/]+)(?:\/(?!search$).*)?$/,
    root: CHANNELS_ROOT,
    section: 'channels',
    type: 'detail',
  },
  {
    // The Threads inbox and the unread list are Channels-section lists, one
    // step in from the root — not tab roots of their own. The inbox shows a
    // research brief over itself (its cards and composers open one there).
    depth: 1,
    fillsViewport: true,
    intent: { state: ['research', 'cursor', 'page', 'scope', 'trail', 'limit'] },
    parentOf: toChannels,
    pattern: /^\/(?:channels\/)?threads$/,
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
  {
    // Calendar: the reader's own days, the team's free time, its shifts, and
    // what those are made of, a tab each. The part, the view, the days on
    // screen and what the shift board has a row for live in the address, so a
    // link reopens them. On the team's part `people`, `length`, `calendar` (one
    // calendar kept in Nessie) and `account` (the reader's own, from the menu)
    // do too; `schedule` and `guest` are a doorway's request for a meeting,
    // consumed once (docs/standards/team-calendar.md). The Clients sidebar
    // lists it at /calendar.
    depth: 1,
    fillsViewport: true,
    intent: { consume: ['schedule', 'guest'], state: ['tab', 'view', 'day', 'by', 'part', 'people', 'length', 'calendar', 'account'] },
    parentOf: () => ({ label: 'Back to Clients', pathname: COMMS_ROOT }),
    pattern: /^\/calendar$/,
    root: COMMS_ROOT,
    section: 'comms',
    type: 'detail',
  },
  {
    // One event, and one crew, place or van it is planned with. Opened from a
    // project, a ticket, a customer and the bell too, so Back returns there.
    depth: 2,
    fillsViewport: true,
    parent: 'origin',
    parentOf: () => ({ label: 'Back to Calendar', pathname: '/calendar' }),
    pattern: /^\/calendar\/(events|crews|places|bookables)\/[^/]+$/,
    root: COMMS_ROOT,
    section: 'comms',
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
    fillsViewport: true,
    parentOf: toProjects,
    pattern: /^\/projects\/directory$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'detail',
  },
  {
    depth: 2,
    fillsViewport: true,
    identityOf: match => `shared-board:${match[1]}`,
    parentOf: () => ({ label: 'Back to projects', pathname: '/projects/directory' }),
    pattern: /^\/projects\/shared-boards\/([^/]+)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'detail',
  },
  {
    // A security project (DeepTest): listed with the other projects, opened on
    // its reviews and findings. Before the project rows below, which would
    // otherwise read `security` as a project id.
    depth: 1,
    identityOf: (match) => `security-project:${match[1]}`,
    intent: REVIEW_INTENT,
    keyScope: () => 'security-project',
    parentOf: toProjects,
    pattern: /^\/projects\/security\/([^/]+)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'detail',
  },
  {
    depth: 2,
    identityOf: (match) => `security-finding:${match[1]}:${match[2]}`,
    parentOf: (match) => ({ label: 'Back to the project', pathname: `/projects/security/${match[1]}` }),
    pattern: /^\/projects\/security\/([^/]+)\/findings\/([^/]+)$/,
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
    intent: { consume: ['connect'], state: ['tab', 'source', 'task'] },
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
    pattern: /^\/projects\/([^/]+)\/(?:backlog|insights|docs(?:\/spaces\/[^/]+(?:\/items\/.+)?)?|dashboards|settings)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'tabHost',
  },
  {
    // How the project's code is built, reviewed by DeepTest: a section like the others.
    depth: 1,
    identityOf: (match) => `project:${match[1]}`,
    keyScope: () => 'project',
    intent: REVIEW_INTENT,
    parentOf: toProjects,
    pattern: /^\/projects\/([^/]+)\/architecture$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'tabHost',
  },
  {
    depth: 2,
    identityOf: (match) => `architecture-finding:${match[1]}:${match[2]}`,
    parentOf: (match) => ({ label: 'Back to Architecture', pathname: `/projects/${match[1]}/architecture` }),
    pattern: /^\/projects\/([^/]+)\/architecture\/findings\/([^/]+)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    type: 'detail',
  },
  // A project's tables, pushed over its Docs: the list, its import, a table and a row.
  ...createProjectTablesSurfaces(PROJECTS_ROOT),
  {
    // One dashboard, full screen. Reached from the project's Dashboards list
    // and from the live tiles on its Overview, so Back returns to whichever
    // the reader came from and names the list only on a cold deep link.
    depth: 2,
    fillsViewport: true,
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
  {
    depth: 3,
    fillsViewport: true,
    identityOf: (match) => `dashboard:${match[2]}`,
    keyScope: (identity) => identity,
    parentOf: (match) => ({
      label: 'Back to dashboard',
      pathname: `/projects/${match[1]}/dashboards/${match[2]}`,
    }),
    intent: { state: ['message'] },
    pattern: /^\/projects\/([^/]+)\/dashboards\/([^/]+)\/designer$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    splitInline: true,
    type: 'nested',
  },
  {
    depth: 4,
    fillsViewport: true,
    identityOf: (match) => `dashboard:${match[2]}`,
    keyScope: (identity) => identity,
    parentOf: (match) => ({
      label: 'Back to Dashboard Designer',
      pathname: `/projects/${match[1]}/dashboards/${match[2]}/designer`,
    }),
    intent: { state: ['message'] },
    pattern: /^\/projects\/([^/]+)\/dashboards\/([^/]+)\/designer\/(?:replies|tools)\/([^/]+)$/,
    root: PROJECTS_ROOT,
    section: 'projects',
    splitInline: true,
    type: 'nested',
  },

  // ── Dev ──────────────────────────────────────────────────────────────────
  ...createDevSurfaces(DEV_ROOT),
  ...financeSurfaces,

  ...createKnowledgeSurfaces(KNOWLEDGE_ROOT, KNOWLEDGE_INTENT, KNOWLEDGE_VIEW_INTENT),

  // ── Tables, a page of Docs ───────────────────────────────────────────────
  ...createTablesSurfaces(KNOWLEDGE_ROOT),

  // ── Admin ────────────────────────────────────────────────────────────────
  ...createAdminSurfaces(ADMIN_ROOT),
  ...createAdminOrganizationSurfaces(ADMIN_ROOT),
  ...createSmsSurfaces(ADMIN_ROOT),
  ...createEmailAddressSurfaces(ADMIN_ROOT),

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

  // ── Family ───────────────────────────────────────────────────────────────
  // A family team's sections, declared by each section's own folder.
  ...FAMILY_SURFACES,
]

// The screens that are deliberately outside the navigation stack (plan §5,
// "Outside"): unauthenticated entry points, the not-found catch-all, and the
// desktop shell's one-document window. They render without the shell, so they
// have no section, no depth and no Back. The totality gate reads this list
// rather than keeping its own copy.
//
// Standalone document and browser windows have in-shell equivalents in
// Knowledge and in a conversation's Browser column. Shared links open
// directly as recipient pages.
export const OUTSIDE_STACK_PATHS = [
  '/team-archived',
  '/bootstrap',
  '/browser-window/:sessionId',
  '/documents/:spaceId/:pageId',
  '/newsletter/unsubscribe/:token',
  '/shared/:token',
  '/newsletter/subscribe/:formId',
  '/newsletter/subscribe/:formId/:outcome',
  '/contact/:formId',
  '/contact/:formId/:outcome',
  '/login',
  '/site-agent/embed/:publicId',
  '/site-agent/sign-in/:publicId',
  '*',
]

/** Entry screens have no stack but use the same declared one-shot intent owner. */
export const OUTSIDE_STACK_INTENTS: Readonly<Record<string, SurfaceIntent>> = {
  '/login': { consume: ['launch', 'sso_intent'] },
}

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
