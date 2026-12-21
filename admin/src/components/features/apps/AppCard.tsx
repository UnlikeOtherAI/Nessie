import { useState } from 'react'
import type { AppSummaryRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { useSeenInViewport } from '../../../hooks/useSeenInViewport'
import { prewarmRowHandlers, usePrewarm } from '../../../navigation/prewarm'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { HoverHint } from '../../primitives/HoverHint'
import type { IconName } from '../../primitives/icons'
import { Pill } from '../../primitives/Pill'
import { AppConnectDialog } from './AppConnectDialog'
import { AppIcon } from './AppIcon'
import { AppIconBadge } from './AppIconBadge'
import { AppTrustBadge } from './AppTrustBadge'
import {
  APP_KIND_PILL_TONE,
  appCardAction,
  appCardMeta,
  appCardStatus,
  appCardTestId,
  appCategoryLabel,
  appKindPill,
  appOpenHref,
  type AppCardStatusTone,
} from './app-card-presentation'
import { appTrustOrigin, appTrustState, builtInAppText, showsTrustBadgeOnCard } from './app-trust'
import { appText } from '../../../i18n/apps'
import { CatalogueHighlight } from '../../shared/catalogue/CatalogueHighlight'
import {
  CATALOGUE_CARD_ACTION_CLASS,
  CATALOGUE_CARD_CLASS,
  CATALOGUE_CARD_LINK_CLASS,
} from '../../shared/catalogue/catalogue-grid'

/**
 * The one card for every app — remote, built-in, custom. Which kind it is shows
 * in its pill and its action, never in a different layout: a shelf reads as a
 * shelf only while every tile has the same shape.
 */

type AppCardProps = {
  app: AppSummaryRecord
  /** `wide` is the Featured strip's tile; same component, more width. */
  layout?: 'grid' | 'wide'
  /** Why this app matched, when the match landed somewhere invisible. */
  provenance?: string | null
  /** The live search term, so the matched run can be marked in place. */
  query?: string
}

// A built-in row's cube says what its trust chip says, from the same words.
const KIND_BADGES: Record<'builtin' | 'remote', () => {
  description: string
  icon: IconName
  label: string
}> = {
  builtin: () => ({ ...builtInAppText(), icon: 'box' }),
  remote: () => ({ description: appText('app.remoteHelp'), icon: 'globe', label: appText('app.remote') }),
}

const ACTION_TONE = CATALOGUE_CARD_ACTION_CLASS

// `muted` is the one hollow dot: a turned-off account is the same relationship
// in its off position, so it keeps the shape and loses the fill.
const STATUS_INDICATOR_TONE: Record<AppCardStatusTone, string> = {
  accent: 'bg-[color:var(--thinking)]',
  danger: 'bg-[color:var(--danger-text)]',
  muted: 'border border-[color:var(--tx3)]',
  success: 'bg-[color:var(--success-text)]',
  warning: 'bg-[color:var(--warning-text)]',
}

const STATUS_COUNT_TONE: Record<AppCardStatusTone, string> = {
  accent: 'text-[color:var(--thinking)]',
  danger: 'text-[color:var(--danger-text)]',
  muted: 'text-[color:var(--tx3)]',
  success: 'text-[color:var(--success-text)]',
  warning: 'text-[color:var(--warning-text)]',
}

/**
 * Every connection state, in the width of a dot: one mark, tone-coded, with the
 * number of accounts beside it when there is more than one. A card sits in a
 * shelf of cards, so a state that reserves a tracked uppercase pill's width
 * ("CONNECTED", "2 ACCOUNTS") crowds out the app's own name and its action for
 * a fact the dot already carries.
 *
 * The words are not lost — the dot is a `HoverHint`, the same explain-on-demand
 * control as the attribute badges above it, so hover, focus and tap all open a
 * titled panel saying what the state is and what to do about it. The detail
 * hero renders the same `label` in full.
 */
const AppCardStatusIndicator = ({
  count,
  description,
  label,
  tone,
}: Pick<
  Extract<ReturnType<typeof appCardStatus>, { kind: 'indicator' }>,
  'count' | 'description' | 'label' | 'tone'
>) => (
  <HoverHint
    className={`h-6 gap-1 rounded-full ${count === null ? 'w-6' : 'px-1.5'}`}
    description={description}
    label={label}
    testId="app-card-status"
  >
    <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${STATUS_INDICATOR_TONE[tone]}`} />
    {count === null ? null : (
      <span aria-hidden="true" className={`text-xs font-medium ${STATUS_COUNT_TONE[tone]}`}>
        {count}
      </span>
    )}
  </HoverHint>
)

export const AppCard = ({ app, layout = 'grid', provenance = null, query = '' }: AppCardProps) => {
  const [card, seen] = useSeenInViewport<HTMLElement>()
  const [connectOpen, setConnectOpen] = useState(false)
  const prewarm = usePrewarm()
  const openRoute = useOpenRoute()
  const openHref = appOpenHref(app)
  const status = appCardStatus(app)
  const action = appCardAction(app)
  const kindPill = appKindPill(app)
  const trust = appTrustState(app)
  const kindBadge = !app.featured && (app.distribution === 'builtin' || app.distribution === 'remote')
    ? KIND_BADGES[app.distribution]()
    : null
  const meta = appCardMeta(app)

  return (
    <article
      ref={card}
      className={[
        CATALOGUE_CARD_CLASS,
        layout === 'wide' ? 'w-64 shrink-0 snap-start' : '',
      ].join(' ')}
      data-app-state={app.state}
      data-testid={appCardTestId(app)}
    >
      <div className="flex items-start gap-3">
        {/* Native lazy image loading only defers decoding an already downloaded authenticated blob. */}
        <AppIcon displayName={app.displayName} iconUrl={seen ? app.iconUrl : null} size="card" />
        {/* A tight stack: the title, then the category, then the badges, each
            following the one above it. The title used to reserve two lines
            (`min-h-10`) so that every card's description began at the same y,
            which left a one-line title floating 20px above its own category —
            the identity block read as three unrelated rows. Cards still end
            level because the footer is `mt-auto`, so the reservation bought
            alignment nothing else needed. */}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {/* A stretched link: real anchor semantics and one tab stop for the
              whole tile, while the footer action stays its own control (an
              anchor inside an anchor would not be valid markup). Every state
              gets one — a card that cannot be opened has nowhere to send a
              person whose install has stalled or whose app is unavailable. */}
          <Link
            className={CATALOGUE_CARD_LINK_CLASS}
            data-testid="app-card-open"
            to={openHref}
            {...prewarmRowHandlers(prewarm, openHref)}
          >
            <CatalogueHighlight query={query} text={app.displayName} />
          </Link>
          {/* Two lines, not one: sharing a row with the badges left the
              category truncated to "Project Manag…" on a grid tile, and a
              category the eye cannot read is a filter nobody can use. On its
              own line it has the card's full width. */}
          <span className="truncate text-[11px] leading-4 text-[color:var(--tx3)]">
            {appCategoryLabel(app)}
          </span>
          {/* `-mb-1` claws back the badge buttons' own optical padding: they
              are 24px tall around a 12px glyph, so the row reads lower than it
              measures and an even gap above it looks like a wider one. */}
          <div className="-mb-1 flex min-w-0 items-center gap-1.5 text-[11px]">
            {kindPill && kindBadge ? (
              <AppIconBadge
                description={kindBadge.description}
                icon={kindBadge.icon}
                label={kindBadge.label}
                testId={`app-kind-${app.distribution === 'builtin' ? 'built-in' : 'remote'}`}
                tone={APP_KIND_PILL_TONE[kindPill.tone]}
              />
            ) : kindPill ? (
              <Pill className="font-medium" tone={APP_KIND_PILL_TONE[kindPill.tone]} uppercase={false}>
                {kindPill.label}
              </Pill>
            ) : null}
            {showsTrustBadgeOnCard(trust)
              ? <AppTrustBadge iconOnly origin={appTrustOrigin(app)} state={trust} />
              : null}
          </div>
        </div>
      </div>

      <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-[color:var(--tx2)]">
        <CatalogueHighlight query={query} text={app.shortDescription} />
      </p>

      {provenance ? (
        <p className="truncate text-xs text-[color:var(--tx3)]">{provenance}</p>
      ) : null}

      {meta ? (
        // Hidden in the two-column phone grid, where a card is too narrow to
        // carry it without pushing the footers out of alignment.
        <p className="hidden truncate text-xs text-[color:var(--tx3)] sm:block">{meta}</p>
      ) : null}

      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <div className="min-w-0">
          {status.kind === 'indicator' ? (
            <AppCardStatusIndicator
              count={status.count}
              description={status.description}
              label={status.label}
              tone={status.tone}
            />
          ) : status.kind === 'quiet' ? (
            <span className="truncate text-xs text-[color:var(--tx3)]">{status.label}</span>
          ) : null}
        </div>
        {action.kind === 'link' ? (
          <Link
            className={`${ACTION_TONE[action.tone]} relative z-10`}
            data-testid="app-card-action"
            to={action.href}
          >
            {action.label}
          </Link>
        ) : action.kind === 'connect' ? (
          // Connect stays on this page: the dialog runs the same flow the
          // detail hero drives, so pressing it never navigates away.
          <button
            className={`${ACTION_TONE[action.tone]} relative z-10`}
            data-testid="app-card-action"
            onClick={() => setConnectOpen(true)}
            type="button"
          >
            {action.label}
          </button>
        ) : action.kind === 'open' ? (
          // A built-in app connects on its connector's Integrations page.
          <button
            className={`${ACTION_TONE[action.tone]} relative z-10`}
            data-testid="app-card-action"
            onClick={() => { void openRoute(action.href) }}
            type="button"
          >
            {action.label}
          </button>
        ) : action.kind === 'disabled' ? (
          <button
            // Disabled styling belongs to `.admin-button:disabled` in
            // styles.css — an unlayered `.admin-button:hover` outranks any
            // `disabled:*` utility written here.
            className={`${ACTION_TONE[action.tone]} relative z-10`}
            data-testid="app-card-action"
            disabled
            title={action.title}
            type="button"
          >
            {action.label}
          </button>
        ) : null}
      </div>

      {connectOpen && <AppConnectDialog app={app} onClose={() => setConnectOpen(false)} open />}
    </article>
  )
}
