import { ChannelActionButton } from '../../shared/interface/ChannelActionButton'
/**
 * The chrome every widget wears, on every surface.
 *
 * The freshness mark is not optional and not removable by an author. A
 * confidently-rendered stale number is worse than an error, so a widget always
 * says how old its data is — that guarantee only holds if the mark lives in
 * the frame rather than in each renderer.
 *
 * The frame is a size container (`.dashboard-widget`, styles.css): the grid
 * decides its box, and the frame decides what that box has room for. The body
 * — the number, the plot, the rows — is the last thing to give way.
 */

import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from '../../../i18n/i18n'

import { Pill } from '../../primitives/Pill'
import { SkeletonBlock } from '../../primitives/Skeleton'
import type {
  DashboardWidgetProjection,
  WidgetPresentation,
} from '@nessie/schemas'
import { DashboardMetricIcon } from './DashboardMetricIcon'
import { formatRelative, formatTemporal as formatMoment, tonePill, toneVars } from './widget-format'

type WidgetFrameProps = {
  presentation?: WidgetPresentation
  projection: DashboardWidgetProjection
  children: ReactNode
  onRetry?: () => void
  compact?: boolean
}

const stateDot: Record<string, string> = {
  fresh: 'var(--executing)',
  stale: 'var(--warning)',
  error: 'var(--danger)',
  empty: 'var(--tx3)',
  loading: 'var(--tx3)',
  denied: 'var(--tx3)',
  unsupported: 'var(--tx3)',
}

const FreshnessMark = ({ projection }: { projection: DashboardWidgetProjection }) => {
  const { t } = useTranslation('dashboards')
  const { state, fetchedAt, errorCode } = projection
  // A frozen snapshot must never say "Live". It carries a snapshotId, and that
  // is the only thing separating "these numbers are current" from "these are a
  // quotation of a past moment" — getting it wrong is precisely the
  // confidently-wrong reading the mark exists to prevent.
  const frozen = Boolean(projection.snapshotId)

  const label = (() => {
    if (frozen) {
      return t('freshness_snapshot', { time: fetchedAt ? formatMoment(fetchedAt, i18n.language) : t('freshness_pastMoment') })
    }
    switch (state) {
      case 'fresh':
        return t('freshness_live', { time: formatRelative(fetchedAt, i18n.language) })
      case 'stale':
        return t('freshness_stale', { time: formatRelative(fetchedAt, i18n.language) })
      case 'empty':
        return t('freshness_empty', { time: formatRelative(fetchedAt, i18n.language) })
      case 'loading':
        return t('freshness_firstRefresh')
      case 'denied':
        return t('freshness_noAccess')
      case 'unsupported':
        return t('freshness_adminUpdate')
      case 'error':
      default:
        return fetchedAt ? t('freshness_failed', { time: formatRelative(fetchedAt, i18n.language) }) : t('freshness_unavailable')
    }
  })()
  // A stable code, never an upstream message.
  const detail = errorCode && state !== 'fresh' ? `${label} · ${errorCode}` : label

  return (
    <div
      className="dashboard-widget-freshness"
      data-attention={!frozen && state === 'stale'}
      data-testid="widget-freshness"
      title={detail}
    >
      {frozen ? <span aria-hidden>📌</span> : (
        <span
          aria-hidden
          className="inline-block h-1.5 w-1.5 rounded-full"
          style={{ background: stateDot[state] ?? 'var(--tx3)' }}
        />
      )}
      {/* The card hides the wording when it is too narrow for it; the dot's
          colour and the title above still say it. */}
      <span className="dashboard-widget-freshness-label">{detail}</span>
    </div>
  )
}

export const WidgetFrame = ({
  presentation,
  projection,
  children,
  onRetry,
  compact,
}: WidgetFrameProps) => {
  const { t } = useTranslation('dashboards')
  const dense = compact || presentation?.density === 'compact'
  const style = presentation?.style === 'compact' ? 'quiet' : presentation?.style ?? 'standard'
  const tone = presentation ? toneVars[presentation.tone] : toneVars.neutral
  const icon = projection.definition?.kind === 'stat' ? projection.definition.options.icon : undefined

  return (
    <section
      className="dashboard-widget"
      data-density={dense ? 'compact' : 'cozy'}
      data-style={style}
      data-testid="dashboard-widget"
      data-widget-state={projection.state}
      data-widget-kind={projection.kind}
    >
      <header className="dashboard-widget-header">
        {icon ? (
          <span
            aria-label={t('metric', { icon })}
            className="dashboard-widget-icon"
            data-testid="stat-icon"
            role="img"
            style={presentation && presentation.tone !== 'neutral'
              ? { ['--widget-tone-soft' as string]: tone.soft, ['--widget-tone-ink' as string]: tone.text }
              : undefined}
          >
            <DashboardMetricIcon className="h-3.5 w-3.5" icon={icon} />
          </span>
        ) : null}
        <div className="dashboard-widget-heading">
          <div className="flex min-w-0 items-center gap-2">
            {/* Author-supplied strings are React text nodes. Never markup. */}
            <h3
              data-dashboard-widget-title
              className={[
                'min-w-0 truncate font-semibold leading-5 text-[color:var(--tx)]',
                style === 'emphasis' ? 'text-[15px]' : 'text-sm',
              ].join(' ')}
              title={presentation?.title}
            >
              {presentation?.title ?? t('widget')}
            </h3>
            {presentation?.status ? (
              <Pill className="shrink-0" radius="chip" size="sm" tone={tonePill[presentation.status.tone]} uppercase={false}>
                {presentation.status.label}
              </Pill>
            ) : null}
          </div>
          {presentation?.subtitle ? (
            <p className="truncate text-xs leading-4 text-[color:var(--tx3)]" title={presentation.subtitle}>
              {presentation.subtitle}
            </p>
          ) : null}
        </div>
        <FreshnessMark projection={projection} />
      </header>

      <div className="min-h-0 flex-1" data-dashboard-widget-body>{children}</div>

      {presentation?.caption && !dense ? (
        <p className="dashboard-widget-caption" title={presentation.caption}>
          {presentation.caption}
        </p>
      ) : null}

      {projection.state === 'error' && onRetry ? (
        <ChannelActionButton
          className="mt-2 self-start rounded bg-[color:var(--overlay-weak)] px-2 py-1 text-xs text-[color:var(--tx2)]"
          onClick={onRetry}
          type="button"
        >
          {t('retry')}
        </ChannelActionButton>
      ) : null}

      {projection.authorityLabel ? (
        <p className="mt-2 truncate text-[11px] leading-4 text-[color:var(--tx3)]" title={t('freshness_authority')}>
          {projection.authorityLabel}
        </p>
      ) : null}
    </section>
  )
}

// The same tone→token pairs `Pill` draws its chips from — a placeholder is a
// filled panel rather than a chip, so it composes the pair directly instead
// of wearing a chip shape.
const placeholderToneClasses: Record<'neutral' | 'warning' | 'danger', string> = {
  danger: 'bg-[color:var(--danger-soft)] text-[color:var(--danger-text)]',
  neutral: 'bg-[color:var(--overlay-weak)] text-[color:var(--tx3)]',
  warning: 'bg-[color:var(--warning-soft)] text-[color:var(--warning-text)]',
}

/** Shown when data cannot be rendered. Carries server copy only. */
export const WidgetPlaceholder = ({
  title,
  detail,
  tone = 'neutral',
}: {
  title: string
  detail?: string
  tone?: 'neutral' | 'warning' | 'danger'
}) => (
  <div
    className={[
      'flex h-full min-h-[48px] flex-col items-start justify-center gap-0.5 rounded-[var(--radius-sm)] px-3 py-2 text-xs',
      placeholderToneClasses[tone],
    ].join(' ')}
  >
    <span className="font-medium">{title}</span>
    {detail ? <span>{detail}</span> : null}
  </div>
)

/** First-load shimmer: keeps the frame's height so the grid does not jump. */
export const WidgetSkeleton = () => (
  <SkeletonBlock className="h-full min-h-[48px] w-full" />
)
