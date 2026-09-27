import { faCube, faGlobe, type IconDefinition } from '@fortawesome/free-solid-svg-icons'
import { useState } from 'react'
import type { AppSummaryRecord } from '@nessie/schemas'
import { Link } from 'react-router-dom'
import { prewarmRowHandlers, usePrewarm } from '../../../navigation/prewarm'
import { HoverHint } from '../../primitives/HoverHint'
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
  appDetailHref,
  appKindPill,
  type AppCardStatusTone,
} from './app-card-presentation'
import { highlightSegments } from './app-search'
import { showsTrustBadgeOnCard } from './app-trust'
import { appText } from '../../../i18n/apps'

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

const KIND_BADGES: Record<'builtin' | 'remote', {
  descriptionKey: string
  icon: IconDefinition
  labelKey: string
}> = {
  builtin: {
    descriptionKey: 'app.builtInHelp',
    icon: faCube,
    labelKey: 'app.internal',
  },
  remote: {
    descriptionKey: 'app.remoteHelp',
    icon: faGlobe,
    labelKey: 'app.remote',
  },
}

const ACTION_TONE = {
  primary: 'admin-button admin-button-compact admin-button-primary',
  secondary: 'admin-button admin-button-compact admin-button-secondary',
} as const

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

const HighlightedText = ({ query, text }: { query: string; text: string }) => (
  <>
    {highlightSegments(text, query).map((segment, index) =>
      segment.match ? (
        <mark
          className="rounded-sm bg-[color:var(--accent-soft)] px-0.5 text-[color:var(--thinking)]"
          key={`${index}-${segment.text}`}
        >
          {segment.text}
        </mark>
      ) : (
        <span key={`${index}-${segment.text}`}>{segment.text}</span>
      ),
    )}
  </>
)

export const AppCard = ({ app, layout = 'grid', provenance = null, query = '' }: AppCardProps) => {
  const [connectOpen, setConnectOpen] = useState(false)
  const prewarm = usePrewarm()
  const status = appCardStatus(app)
  const action = appCardAction(app)
  const kindPill = appKindPill(app)
  const kindBadge = !app.featured && (app.distribution === 'builtin' || app.distribution === 'remote')
    ? KIND_BADGES[app.distribution]
    : null
  const meta = appCardMeta(app)

  return (
    <article
      className={[
        'relative flex h-full flex-col gap-3 p-4',
        'rounded-[var(--radius-lg)] border border-[color:var(--line)] bg-[color:var(--panel)]',
        'transition-colors duration-[var(--duration-fast)]',
        'cursor-pointer hover:border-[color:var(--border-strong)] hover:bg-[color:var(--main-hover)]',
        layout === 'wide' ? 'w-64 shrink-0 snap-start' : '',
      ].join(' ')}
      data-app-state={app.state}
      data-testid={appCardTestId(app)}
    >
      <div className="flex items-start gap-3">
        <AppIcon displayName={app.displayName} iconUrl={app.iconUrl} size="card" />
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
            className={[
              'line-clamp-2 text-[0.9375rem] font-semibold leading-5',
              'text-[color:var(--tx)]',
              'after:absolute after:inset-0 after:content-[""]',
              'focus-visible:outline-none focus-visible:after:ring-2',
              'focus-visible:after:ring-[color:var(--accent)]',
              'focus-visible:after:rounded-[var(--radius-lg)]',
            ].join(' ')}
            data-testid="app-card-open"
            to={appDetailHref(app)}
            {...prewarmRowHandlers(prewarm, appDetailHref(app))}
          >
            <HighlightedText query={query} text={app.displayName} />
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
                description={appText(kindBadge.descriptionKey)}
                icon={kindBadge.icon}
                label={appText(kindBadge.labelKey)}
                testId={`app-kind-${app.distribution === 'builtin' ? 'built-in' : 'remote'}`}
                tone={APP_KIND_PILL_TONE[kindPill.tone]}
              />
            ) : kindPill ? (
              <Pill className="font-medium" tone={APP_KIND_PILL_TONE[kindPill.tone]} uppercase={false}>
                {kindPill.label}
              </Pill>
            ) : null}
            {showsTrustBadgeOnCard(app.trustLevel) ? (
              <AppTrustBadge iconOnly trustLevel={app.trustLevel} />
            ) : null}
          </div>
        </div>
      </div>

      <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-[color:var(--tx2)]">
        <HighlightedText query={query} text={app.shortDescription} />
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

      <AppConnectDialog app={app} onClose={() => setConnectOpen(false)} open={connectOpen} />
    </article>
  )
}
