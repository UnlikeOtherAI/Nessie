import { DEEP_CRM_PRODUCT_SLUG, type AppDetailRecord } from '@nessie/schemas'
import {
  appCardAction,
  appCategoryLabel,
  type AppCardAction,
  type AppCardActionTone,
} from './app-card-presentation'
import type { ConnectPhase } from '../../../facades/apps/connect-flow'
import { appText } from '../../../i18n/apps'

/**
 * What the app page shows and in which tab
 * (docs/plans/2026-09-26-admin-ux-overhaul.md §6.3): About (what it is and
 * what it can do), Connect (for you, for a project or channel, for the
 * company, in words), Accounts (who connected it), Agents with access, and —
 * for an organisation's administrators — Manage (new capabilities to review,
 * and the lock).
 *
 * Health probes, failure counts, endpoints, and credentials are operational
 * facts that do not render here.
 */

// ─── Tabs ───────────────────────────────────────────────────────────────────

export type AppDetailTab = 'about' | 'connect' | 'accounts' | 'agents' | 'manage'

export const APP_DETAIL_TAB_LABELS: Record<AppDetailTab, string> = {
  get about() { return appText('detail.overview') },
  get connect() { return appText('app.connect') },
  get accounts() { return appText('detail.accountCount') },
  get agents() { return appText('detail.agents') },
  get manage() { return appText('app.manage') },
}

/** Who is reading: an organisation owner or admin also gets Manage. */
export type AppDetailViewer = {
  administers: boolean
}

export type AppDetailTabModel = {
  /** Rendered in parentheses; null keeps the label alone rather than "(0)". */
  count: number | null
  id: AppDetailTab
  label: string
}

export const appIsConnected = (app: AppDetailRecord): boolean => app.connections.length > 0

/**
 * DeepCRM is managed: a team's CRM choice turns it on, and nobody connects an
 * account to it (identity is each person's own sign-in), so its page has no
 * Connect and no Accounts — About, Agents with access, and Manage for the
 * organisation's administrators.
 */
export const appIsManagedDeepCrm = (app: Pick<AppDetailRecord, 'slug'>): boolean =>
  app.slug === DEEP_CRM_PRODUCT_SLUG

/**
 * Removing an app disconnects every account this detail view exposes. It is
 * only a coherent action when the caller can manage every one of them; showing
 * it for a shared account they cannot remove would promise an outcome the
 * server correctly refuses.
 */
export const appCanBeRemoved = (app: AppDetailRecord): boolean =>
  app.connections.length > 0 && app.connections.every((connection) => connection.canDisconnect)

/**
 * The number of things this app can do. The probed list is the truth once it
 * exists; the stored count covers the window before an app has been probed.
 */
export const appCapabilityCount = (app: AppDetailRecord): number | null =>
  app.capabilities.tools.length > 0 ? app.capabilities.tools.length : app.toolCount

/**
 * Accounts appears only once there is one. Before connecting, an empty tab
 * teaches a person that the app has no accounts — which they already know,
 * having not connected it; Connect is where they go instead. Manage is for the
 * people who can act on it, and absent for everyone else.
 */
export const appDetailTabs = (
  app: AppDetailRecord,
  viewer: AppDetailViewer = { administers: false },
): AppDetailTabModel[] => {
  const managedDeepCrm = appIsManagedDeepCrm(app)
  const tabs: AppDetailTabModel[] = [
    { count: null, id: 'about', label: APP_DETAIL_TAB_LABELS.about },
  ]
  // A built-in app connects, lists its accounts and is managed on its
  // Integrations page, which the hero opens; this page only says what it does.
  if (app.integrationPath) return tabs
  if (!managedDeepCrm && app.availableForNewConnections !== false) {
    tabs.push({ count: null, id: 'connect', label: APP_DETAIL_TAB_LABELS.connect })
  }
  if (appIsConnected(app) && !managedDeepCrm) {
    tabs.push({
      count: app.connections.length,
      id: 'accounts',
      label: APP_DETAIL_TAB_LABELS.accounts,
    })
  }
  tabs.push({
    count: app.agentsWithAccess.length > 0 ? app.agentsWithAccess.length : null,
    id: 'agents',
    label: APP_DETAIL_TAB_LABELS.agents,
  })
  if (viewer.administers || app.canEditTransport) {
    tabs.push({ count: null, id: 'manage', label: APP_DETAIL_TAB_LABELS.manage })
  }
  return tabs
}

/**
 * The tab ids this app actually offers, in strip order. It is what
 * `useTabParam` validates `?tab=` against, so an old bookmark to a tab the app
 * no longer has (Accounts after a disconnect) reads as About rather than
 * painting a blank panel. Nothing else resolves a tab: one validator.
 */
export const appDetailTabIds = (tabs: readonly AppDetailTabModel[]): readonly AppDetailTab[] =>
  tabs.map((tab) => tab.id)

// ─── Hero ───────────────────────────────────────────────────────────────────

/** The card's action vocabulary, plus the one thing only this page can do. */
export type AppDetailCta =
  | AppCardAction
  /** Runs the connect flow on this page; never navigates. */
  | { kind: 'connect'; label: string; tone: AppCardActionTone }

/**
 * The hero's primary control.
 *
 * It is the card's decision — the same eight states resolve to the same action,
 * and the label stays the card's one word, because a person standing on
 * GitHub's page under GitHub's name and icon does not need "Connect Nessie to
 * GitHub" spelled out. The card and detail hero share the initial connection
 * review and the Accounts doorway for recovering an existing account. This is
 * a pass-through — kept as a named seam because the hero has diverged from the
 * card before and may again, and one call site is cheaper to change than every
 * consumer.
 */
export const appDetailCta = (app: AppDetailRecord): AppDetailCta => appCardAction(app)

/**
 * Whether the connect flow currently owns the outcome, which is what spends the
 * CTA: pressing Connect twice would start a second handshake over the first.
 * The settled phases are not in flight — an error and a missing key each carry
 * their own control in the panel below, and a finished connect has already
 * flipped the hero.
 */
export const appConnectInFlight = (phase: ConnectPhase): boolean =>
  phase === 'probing' || phase === 'awaiting_authorization' || phase === 'verifying'

/** "by GitHub, Inc. · Development", or just the category when nobody claims it. */
export const appProviderLine = (app: AppDetailRecord): string => {
  const category = appCategoryLabel(app)
  return app.vendor ? appText('detail.providerLine', { vendor: app.vendor, category }) : category
}

/** The line under the CTA: what you get, in the store's own vocabulary. */
export const appHeroMeta = (app: AppDetailRecord): string | null => {
  const capabilities = appCapabilityCount(app)
  if (capabilities === null) return null
  return appText('app.capability', { count: capabilities })
}

// ─── Overview ───────────────────────────────────────────────────────────────

export type AppDetailStat = { label: string; value: string }

/**
 * "What did I get?" — the only telemetry a member needs. A tile with nothing to
 * report is cut rather than shown as zero: failure counts and health probes are
 * owner-ops data.
 */
export const appDetailStats = (app: AppDetailRecord): AppDetailStat[] => {
  const stats: AppDetailStat[] = []
  const capabilities = appCapabilityCount(app)
  if (capabilities !== null) {
    stats.push({ label: appText('detail.capabilityCount'), value: String(capabilities) })
  }
  if (app.resourceCount !== null) {
    stats.push({ label: appText('detail.resources'), value: String(app.resourceCount) })
  }
  if (app.promptCount !== null) {
    stats.push({ label: appText('detail.prompts'), value: String(app.promptCount) })
  }
  // DeepCRM's one connection is the team's managed instance, not a person's
  // account: there is no Accounts tab to count for.
  if (app.connections.length > 0 && !appIsManagedDeepCrm(app)) {
    stats.push({ label: appText('detail.accountCount'), value: String(app.connections.length) })
  }
  return stats
}

export type AppDetailLink = { href: string; label: string }

export const appDetailLinks = (app: AppDetailRecord): AppDetailLink[] =>
  [
    { href: app.websiteUrl, label: appText('detail.website') },
    { href: app.documentationUrl, label: appText('detail.documentation') },
    { href: app.repositoryUrl, label: appText('detail.sourceCode') },
  ].flatMap((entry) => (entry.href ? [{ href: entry.href, label: entry.label }] : []))

// ─── Empty and absent states ────────────────────────────────────────────────

export type AppEmptyMessage = { body: string; title: string }

/**
 * "Why can't my agent see this tool?" is the support question this page exists
 * to pre-answer, and the answer differs by one fact: whether the app is
 * connected at all.
 */
export const agentsAccessEmptyMessage = (app: AppDetailRecord): AppEmptyMessage =>
  appIsConnected(app)
    ? {
      body:
          appText('detail.agentsConnected'),
      title: appText('detail.noAgents'),
    }
    : {
      body: appText('detail.agentsNotConnected'),
      title: appText('detail.noAgents'),
    }

/**
 * The capability list renders before connecting too — "is this worth
 * connecting?" is answered by what it can do — so the note says which of the
 * two lists a person is looking at.
 */
export const capabilitiesNote = (app: AppDetailRecord): string | null => {
  if (app.availableForNewConnections === false) return null
  if (app.capabilities.tools.length === 0) {
    return appText('detail.noCapabilities')
  }
  return appIsConnected(app) ? null : appText('detail.connectToEnable')
}

export const connectionsEmptyMessage: AppEmptyMessage = {
  body: appText('detail.connectAccountBody'),
  title: appText('detail.noAccounts'),
}

export const appNotFoundMessage = (isPending: boolean): string =>
  isPending ? appText('detail.loading') : appText('detail.notFound')
