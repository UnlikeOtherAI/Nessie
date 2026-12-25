import type { AppDetailRecord, AppSummaryRecord } from '@nessie/schemas'
import { appText } from '../../../i18n/apps'
import { appCategoryText } from './app-i18n'
import type { PillTone } from '../../primitives/Pill'

/**
 * Everything one card decides, as plain data.
 *
 * One card component renders every app — remote, first-party built-in, custom —
 * so the differences between them live here as status/action/pill values rather
 * than as a second card. Card copy is outcome-first by rule: "Connected",
 * "Reconnect", "3 accounts"; never "OAuth token expired" or "SSE unreachable".
 */

// ─── Links ──────────────────────────────────────────────────────────────────

export type AppLinkTarget = Pick<AppSummaryRecord, 'id' | 'slug'>

/**
 * The detail route prefers the slug because that URL is meant to be pasted to a
 * teammate and to survive a rename. An app with no slug assigned yet still has
 * to be reachable, so its id stands in.
 */
export const appDetailHref = (app: AppLinkTarget, tab?: string): string =>
  `/admin/apps/${encodeURIComponent(app.slug ?? app.id)}${tab ? `?tab=${tab}` : ''}`

/**
 * Where a card's title opens. A built-in app is one of Nessie's own
 * connectors, whose Integrations page holds its sign-in and accounts, so its
 * card opens that page; every other app opens its detail page.
 */
export const appOpenHref = (app: AppLinkTarget & Pick<AppSummaryRecord, 'integrationPath'>): string =>
  app.integrationPath ?? appDetailHref(app)

// Connect never leaves Apps: the card's button opens `AppConnectDialog`, which
// runs the same `useAppConnectFlow` as the detail page.

// ─── Icon fallback ──────────────────────────────────────────────────────────

/**
 * Initials for an app with no icon. A generic puzzle piece on every un-iconed
 * card makes a shelf of identical tiles; two letters at least stay distinct.
 */
export const appIconInitials = (displayName: string): string => {
  const words = displayName.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  if (words.length === 1) return (words[0] as string).slice(0, 2).toUpperCase()
  return `${(words[0] as string)[0]}${(words[1] as string)[0]}`.toUpperCase()
}

// ─── Footer status ──────────────────────────────────────────────────────────

export type AppCardStatusTone = 'accent' | 'danger' | 'muted' | 'success' | 'warning'

export type AppCardStatus =
  /** Available and healthy: absence of status is the signal. */
  | { kind: 'none' }
  /**
   * A dot, and a number beside it when more than one account sits behind it.
   * Every connected state is one of these — a card is a tile in a shelf, and a
   * tracked uppercase pill reading "CONNECTED" beside a "Manage" button was
   * wider than the app's own name for a fact the dot already carries.
   *
   * The words survive in two halves: `label` is the state's name, which the
   * dot's hint titles and the detail hero renders as a pill, and `description`
   * is the sentence under it — what the state means, or what to do about it.
   */
  | {
    kind: 'indicator'
    count: number | null
    description: string
    label: string
    tone: AppCardStatusTone
  }
  /** Quiet `--tx3` text — an uppercase tracked pill saying "Available" shouts. */
  | { kind: 'quiet'; label: string }

const pluralAccounts = (count: number): string =>
  appText('app.account', { count })

/**
 * The number only appears where it says something: one account is the ordinary
 * case and a lone "1" beside a dot is noise.
 */
const accountCount = (app: AppSummaryRecord): number | null =>
  app.connectionCount > 1 ? app.connectionCount : null

/**
 * An unhealthy state is derived by precedence from a set of accounts
 * (`deriveAppCardState`), so with several connected the card knows one of them
 * needs attention but not how many. The sentence says exactly that much and no
 * more — "at least one", never a count it cannot prove; the accounts tab is
 * where each one is named.
 */
const unhealthyDescription = (
  app: AppSummaryRecord,
  single: string,
  several: string,
): string =>
  app.connectionCount > 1
    ? appText('app.capabilityStatus', { count: app.connectionCount, status: several })
    : single

export const appCardStatus = (app: AppSummaryRecord): AppCardStatus => {
  // A built-in was never connected to anything, so "Connected" would be a
  // claim about a relationship that does not exist.
  if (app.distribution === 'builtin' && !app.integrationPath && app.state === 'available') {
    return { kind: 'quiet', label: `● ${appText('app.alwaysAvailable')}` }
  }

  switch (app.state) {
    case 'available':
      return { kind: 'none' }
    case 'connecting':
      return {
        kind: 'indicator',
        count: accountCount(app),
        description: appText('app.connectingHelp'),
        label: appText('app.connecting'),
        tone: 'accent',
      }
    case 'connected':
      return {
        kind: 'indicator',
        count: null,
        description: appText('app.connectedHelp'),
        label: appText('app.connected'),
        tone: 'success',
      }
    case 'multiple_accounts':
      return {
        kind: 'indicator',
        count: app.connectionCount,
        description: appText('app.multipleConnected', { count: app.connectionCount }),
        label: `${pluralAccounts(app.connectionCount)} ${appText('app.connected').toLocaleLowerCase()}`,
        tone: 'success',
      }
    case 'auth_expired':
      return {
        kind: 'indicator',
        count: accountCount(app),
        description: unhealthyDescription(
          app,
          appText('app.expiredHelp'),
          appText('app.statusNeedsSignIn'),
        ),
        label: appText('app.needsReconnect'),
        tone: 'warning',
      }
    case 'error':
      return {
        kind: 'indicator',
        count: accountCount(app),
        description: unhealthyDescription(
          app,
          appText('app.errorHelp'),
          appText('app.statusCouldNotReach'),
        ),
        label: appText('app.connectionError'),
        tone: 'danger',
      }
    // Every account switched off — the same dot in its off position, drawn
    // hollow, because this is the same relationship and not an availability
    // verdict.
    case 'paused':
      return {
        kind: 'indicator',
        count: accountCount(app),
        description: app.connectionCount > 1
          ? appText('app.pausedMany', { count: app.connectionCount })
          : appText('app.pausedHelp'),
        label: appText('app.turnedOff'),
        tone: 'muted',
      }
    case 'disabled':
      return { kind: 'quiet', label: appText('app.unavailable') }
    case 'unavailable':
      return { kind: 'quiet', label: appText('app.unavailableNow') }
  }
}

// ─── Footer action ──────────────────────────────────────────────────────────

export type AppCardActionTone = 'primary' | 'secondary'

/** Where the decision behind a refusal actually lives, when a page owns it. */
export type AppUnavailableLink = { href: string; label: string }

export type AppCardAction =
  /** Nothing a person can do from a card — the detail view says why in words. */
  | { kind: 'none' }
  | { kind: 'link'; href: string; label: string; tone: AppCardActionTone }
  /** Opens the connect dialog on this page — connecting never navigates away. */
  | { kind: 'connect'; label: string; tone: AppCardActionTone }
  /**
   * Opens a built-in app's Integrations page, which connects it: a person's
   * action, so it goes through `useOpenRoute`.
   */
  | { kind: 'open'; href: string; label: string; tone: AppCardActionTone }
  /** `title` is a tooltip, so it stays a complete sentence with no link in it. */
  | { kind: 'disabled'; label: string; title: string; tone: AppCardActionTone }

export type AppUnavailableExplanation = {
  text: string
  /** Where the decision lives, for surfaces with room to render an anchor. */
  link: AppUnavailableLink | null
}

/**
 * Why this app cannot be connected here, in one sentence that always names
 * either what the person can do or who can change it.
 *
 * The first two cases keep the button visible and disabled rather than hiding
 * it: a missing button reads as a missing feature, a disabled one with a reason
 * reads as somebody else's call.
 *
 * The three verdicts below — blocked, retired, unreachable — belong to the
 * states with no button at all, and all three used to return null. The detail
 * hero builds its explanation from exactly this function, so the surface whose
 * whole job is to explain rendered a bare "Unavailable" and stopped. Which
 * verdict it is stays legible from the wire: `trustLevel` carries the
 * moderation block, and `state` separates a retired app from one whose server
 * could not be reached, so no new field is needed to say it.
 */
export const appUnavailableExplanation = (
  app: AppSummaryRecord,
): AppUnavailableExplanation | null => {
  if (app.managedByIntegration) {
    return {
      text: appText('app.managedIntegration'),
      link: null,
    }
  }
  if (app.locked) return { text: appText('app.managed'), link: null }
  if (app.operatorNotEnabled) return { text: appText('app.operatorNotEnabled'), link: null }

  // Gated on the two action-less states rather than on the underlying flags, so
  // a verdict can never be worded over an app that is connected and working.
  if (app.state === 'disabled') {
    return app.trustLevel === 'blocked'
      ? {
        text: appText('app.blocked'),
        link: null,
      }
      : {
        text: appText('app.retired'),
        link: null,
      }
  }
  if (app.state === 'unavailable') {
    return {
      text: appText('app.unreachable'),
      link: null,
    }
  }
  return null
}

/**
 * What answers a person who was asked to connect this app and cannot do it here:
 * the app's own page, or the reason. Null when the connection can start.
 */
export const appConnectObstacle = (
  app: AppSummaryRecord & Pick<AppDetailRecord, 'availableForNewConnections'>,
): { href: string; label: string } | { reason: string } | null => {
  // Built-ins own their setup pages. A connected remote can still add another personal account.
  const action = appCardAction(app)
  if (action.kind === 'open' || (app.distribution === 'builtin' && action.kind === 'link')) {
    return { href: action.href, label: action.label }
  }
  if (action.kind === 'disabled') return { reason: action.title }
  const blocked = appUnavailableExplanation(app)
  if (blocked || !app.availableForNewConnections || app.distribution === 'builtin') {
    return { reason: blocked?.text ?? appText('catalog.unavailableForNewConnections') }
  }
  return null
}

/**
 * A built-in app's every action is its Integrations page: that page signs the
 * person in, lists the account and reconnects it, so the card names the step
 * and the page does it.
 */
const builtinIntegrationAction = (app: AppSummaryRecord, href: string): AppCardAction => {
  // Every permission it would ask for is one the operator has not approved for
  // this installation's sign-in: say so, rather than open a page that cannot
  // grant anything.
  if (app.operatorNotEnabled) {
    return { kind: 'disabled', label: appText('app.notAvailableYet'), title: appText('app.operatorNotEnabled'),
      tone: 'primary' }
  }
  switch (app.state) {
    case 'available':
      return { kind: 'open', href, label: appText('app.connect'), tone: 'primary' }
    case 'auth_expired':
      return { kind: 'open', href, label: appText('app.reconnect'), tone: 'primary' }
    case 'error':
      return { kind: 'open', href, label: appText('app.retry'), tone: 'primary' }
    case 'disabled':
    case 'unavailable':
      return { kind: 'none' }
    default:
      return { kind: 'open', href, label: appText('app.manage'), tone: 'secondary' }
  }
}

export const appCardAction = (app: AppSummaryRecord): AppCardAction => {
  if (app.integrationPath) return builtinIntegrationAction(app, app.integrationPath)
  // "Open", never "Connect": there is no account to connect, only a surface to
  // visit, and the detail page is that surface.
  if (app.distribution === 'builtin' && app.state === 'available') {
    return { kind: 'link', href: appDetailHref(app), label: appText('app.open'), tone: 'secondary' }
  }

  const blocked = appUnavailableExplanation(app)
  const action = (label: string, target: 'connect' | 'accounts'): AppCardAction =>
    blocked !== null
      ? { kind: 'disabled', label, title: blocked.text, tone: 'primary' }
      : target === 'accounts'
        ? { kind: 'link', href: appDetailHref(app, 'accounts'), label, tone: 'secondary' }
        : { kind: 'connect', label, tone: 'primary' }

  switch (app.state) {
    case 'available':
      return action(appText('app.connect'), 'connect')
    case 'connecting':
      // Not "Finishing the connection" — an install waiting on a key nobody
      // has entered is in this state indefinitely, and the card must not
      // promise it is about to resolve itself. Opening the app is the way on,
      // so the action *is* that doorway rather than a disabled restatement of
      // the "Connecting…" pill beside it. Two elements reading the same word,
      // one of them dead, named no decision and looked like a rendering fault.
      return {
        kind: 'link',
        href: appDetailHref(app, 'accounts'),
        label: appText('app.finishSetup'),
        tone: 'secondary',
      }
    case 'connected':
    case 'multiple_accounts':
      return {
        kind: 'link',
        href: appDetailHref(app, 'accounts'),
        label: appText('app.manage'),
        tone: 'secondary',
      }
    // `paused` still belongs in the connected family — the accounts exist, and
    // the tab names each one and offers connecting a fresh account, which is
    // the way back to a working app. It says "View accounts" rather than
    // "Manage" because nothing in the product switches a paused install back
    // on: there is no such endpoint, and the accounts list renders name,
    // status and error with no control. "Manage" sent the one person who cares
    // to a page that read "Turned off" back at them.
    case 'paused':
      return {
        kind: 'link',
        href: appDetailHref(app, 'accounts'),
        label: appText('app.viewAccounts'),
        tone: 'secondary',
      }
    case 'auth_expired':
      return action(appText('app.reconnect'), 'accounts')
    case 'error':
      return action(appText('app.retry'), 'accounts')
    case 'disabled':
    case 'unavailable':
      return { kind: 'none' }
  }
}

// Every card opens, in every state. `connecting` used to be the exception, on
// the assumption it lasts seconds — but it is `lifecycleState: 'pending_setup'`,
// which every install starts in and only a passing Test leaves. One waiting on
// an API key, or on an OAuth flow nobody finished, sits there indefinitely, and
// a card that neither opens nor offers a control is a dead end in the
// catalogue. The detail page is where such a connection is diagnosed and
// re-driven, so it has to stay one click away.

// ─── Attribute pills ────────────────────────────────────────────────────────

export type AppKindPillTone = 'accent' | 'info' | 'neutral'

/** The one place a kind's tone becomes the shared `Pill`'s tone vocabulary. */
export const APP_KIND_PILL_TONE: Record<AppKindPillTone, PillTone> = {
  accent: 'accent',
  info: 'info',
  neutral: 'muted',
}

export type AppKindPill = { label: string; tone: AppKindPillTone }

/**
 * At most one attribute pill beside the category, in a fixed priority, because
 * two pills plus a status pill turns a card into a legend. `package`
 * distribution earns none: how an app is delivered is not a fact a person
 * browsing a shelf acts on.
 */
export const appKindPill = (app: AppSummaryRecord): AppKindPill | null => {
  if (app.featured) return { label: appText('app.featured'), tone: 'accent' }
  if (app.distribution === 'builtin') return { label: appText('app.builtIn'), tone: 'neutral' }
  if (app.distribution === 'remote') return { label: appText('app.remote'), tone: 'info' }
  return null
}

export const appCategoryLabel = (app: AppSummaryRecord): string =>
  appCategoryText(app.primaryCategory)

// ─── Meta line ──────────────────────────────────────────────────────────────

/**
 * One fact under the description, never two. A capability count answers "what
 * do I get?"; until the app has been probed there is no count, and the
 * publisher's name is the next most useful thing to know.
 */
export const appCardMeta = (app: AppSummaryRecord): string | null => {
  if (app.toolCount !== null) {
    return appText('app.capability', { count: app.toolCount })
  }
  return app.vendor ? appText('app.accountByVendor', { vendor: app.vendor }) : null
}

/** Stable per-app hook for the end-to-end tests; the slug when there is one. */
export const appCardTestId = (app: AppLinkTarget): string => `app-card-${app.slug ?? app.id}`
