import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentPortraitRedrawStarted, AgentPortraitRedrawSummary } from '@nessie/schemas'

import { Notice } from '../../primitives/Notice'
import { SettingsGroup } from '../../shared/SettingsRows'

export type PortraitRedrawOfferProps = {
  /** The style was changed on this visit, so the offer is news: bring it into view once. */
  announce: boolean
  failed: boolean
  onRedraw: () => void
  /** What the redraw this person started is doing; null before they press. */
  started: AgentPortraitRedrawStarted | null
  starting: boolean
  /** What a redraw would do now; null while it is read or when nobody may start one. */
  summary: AgentPortraitRedrawSummary | null
}

/**
 * The offer to redraw the team's existing portraits in its style, under the
 * picker that set it.
 *
 * It is on screen only while it carries news: portraits that are not in the
 * style yet, or a redraw in progress. It says what each kind of portrait
 * costs before the button is pressed — ready-made portraits are swapped in
 * for free, new drawings are charged to the team, a person's own picture is
 * never replaced — and the button names how many it changes. Nothing asks
 * twice: the cost is beside the button, and the press starts it.
 */
export const PortraitRedrawOffer = ({
  announce, failed, onRedraw, started, starting, summary,
}: PortraitRedrawOfferProps) => {
  const { t } = useTranslation('settings')
  const frame = useRef<HTMLDivElement | null>(null)
  const outdated = summary ? summary.free + summary.billed : 0
  const visible = started !== null || outdated > 0
  const shouldAnnounce = announce && visible && started === null
  useEffect(() => {
    if (shouldAnnounce) frame.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [shouldAnnounce])

  if (!visible) return null

  return (
    <div data-testid="portrait-redraw" ref={frame}>
      <SettingsGroup title={t('portraits.redraw.title')}>
        <div className="settings-group-inset grid gap-3">
          {started ? (
            <p className="text-sm text-[color:var(--tx)]" role="status">
              {t('portraits.redraw.started', { count: outdated > 0 ? outdated : started.free + started.billed })}
            </p>
          ) : summary ? (
            <>
              <p className="text-sm font-medium text-[color:var(--tx)]">
                {t('portraits.redraw.outdated', { count: outdated })}
              </p>
              <ul className="grid list-disc gap-1 pl-5 text-sm text-[color:var(--tx2)]">
                {summary.free > 0 ? <li>{t('portraits.redraw.free', { count: summary.free })}</li> : null}
                {summary.billed > 0 ? <li>{t('portraits.redraw.billed', { count: summary.billed })}</li> : null}
              </ul>
              {summary.uploaded > 0 ? (
                <p className="text-sm text-[color:var(--tx3)]">
                  {t('portraits.redraw.uploaded', { count: summary.uploaded })}
                </p>
              ) : null}
              {failed ? <Notice role="alert" size="sm" tone="danger">{t('portraits.redraw.failed')}</Notice> : null}
              <div>
                <button
                  className="admin-button admin-button-secondary"
                  disabled={starting}
                  onClick={onRedraw}
                  type="button"
                >
                  {starting ? t('portraits.redraw.starting') : t('portraits.redraw.action', { count: outdated })}
                </button>
              </div>
            </>
          ) : null}
        </div>
      </SettingsGroup>
    </div>
  )
}
