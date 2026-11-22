import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'

import { userDisplayLabel } from '../../../lib/user-display-label'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { UserAvatar } from '../../shared/UserAvatar'
import { Popover } from '../../overlays/Popover'
import {
  clockDifferenceHours, othersInMeeting, zonePlace,
  type AvailabilityRow, type FreeSlotBlock, type LaneBlock, type LaneState, type PersonNow, type VisibleHours,
} from './availability'
import { dayKey, type PersonColour } from './days'

export type AvailabilityFormats = {
  /** A day heading in the week view: "Mon 23". */
  day: Intl.DateTimeFormat
  /** A block's own day, when it is not the day on screen: "Mon 23 Nov". */
  date: Intl.DateTimeFormat
  time: Intl.DateTimeFormat
}

const REASONS: Record<Exclude<LaneState, 'shown'>, string> = {
  hidden: 'row.hidden',
  needs_permission: 'row.needsPermission',
  not_connected: 'row.notConnected',
  unavailable: 'row.unavailable',
}

/**
 * Who is free: one row per person, time across. A block is the person's busy
 * time, titled where they show the team what it is; a lane that cannot be
 * drawn says why in words, because not knowing is never "free".
 */
export const AvailabilityGrid = ({
  rows, days, hours, now, nowPercent, statuses, colours, formats, todayKey, onOpenPerson, free, onPickSlot, guestNames,
}: {
  rows: readonly AvailabilityRow[]
  days: readonly Date[]
  hours: VisibleHours
  now: Date
  /** Where "now" falls in the lanes, in percent; null when it is not on screen. */
  nowPercent: number | null
  /** What each shown person is doing now; only given while today is on screen. */
  statuses: ReadonlyMap<string, PersonNow> | null
  colours: ReadonlyMap<string, PersonColour>
  formats: AvailabilityFormats
  todayKey: string
  onOpenPerson: (userId: string) => void
  /**
   * When everyone whose calendar can be checked is free together: the first
   * row. `checked` of `total` people could be checked; the rest never count as free.
   */
  free: { blocks: readonly FreeSlotBlock[]; checked: number; total: number }
  onPickSlot: (slot: { start: Date; end: Date }) => void
  /** Teammates by the address they are invited at, lower-cased: a guest who is one is named. */
  guestNames: ReadonlyMap<string, string>
}) => {
  const { t, i18n } = useTranslation('teamCalendar')
  const { token } = useAuthSession()
  const anchorRef = useRef<HTMLElement | null>(null)
  const [open, setOpen] = useState<{ block: LaneBlock; row: AvailabilityRow } | null>(null)
  const nameOf = (row: AvailabilityRow) => (row.self ? t('you') : userDisplayLabel(row.displayName))
  // The meeting under the pointer or the keyboard: every row's block of it is outlined together.
  const [pointed, setPointed] = useState<string | null>(null)
  const linked = open?.block.meeting ?? pointed
  const names = new Intl.ListFormat(i18n.language, { style: 'long', type: 'conjunction' })
  const alsoIn = (block: LaneBlock, row: AvailabilityRow): string | null => {
    const others = othersInMeeting(rows, block, row.userId)
    return others.length > 0 ? t('details.alsoIn', { names: names.format(others.map(nameOf)) }) : null
  }
  const week = days.length > 1
  const hourCount = hours.to - hours.from
  // A day shows its hours; a week shows its days, each split at the same hours.
  const divisions = week ? days.length : hourCount
  const labelEvery = !week && hourCount > 14 ? 2 : 1
  // Where the lanes scroll sideways (a phone), they open on the hour before now, or on the working
  // morning of another day, or on today in a week: what a person came to see, not seven in the morning.
  const gridRef = useRef<HTMLDivElement | null>(null)
  const firstDay = dayKey(days[0]!)
  const opensAt = nowPercent !== null
    ? week ? Math.floor((nowPercent / 100) * divisions) / divisions : Math.max(0, nowPercent / 100 - 1 / divisions)
    : week ? 0 : Math.max(0, (8 - hours.from) / hourCount)
  const opensAtRef = useRef(opensAt)
  useLayoutEffect(() => { opensAtRef.current = opensAt })
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (grid && grid.scrollWidth > grid.clientWidth) grid.scrollLeft = Math.round(opensAtRef.current * grid.scrollWidth)
    // Once per view and day shown: the minute hand moving must not pull the lanes back.
  }, [firstDay, week, hours.from, hours.to])
  const whenOf = (block: LaneBlock) => {
    if (block.allDay) return t('allDay')
    const range = t('timeRange', { start: formats.time.format(block.start), end: formats.time.format(block.end) })
    const onScreen = days.some((day) => dayKey(day) === dayKey(block.start)) && !week
    return onScreen ? range : `${formats.date.format(block.start)}, ${range}`
  }
  const whatOf = (block: LaneBlock) =>
    block.title !== undefined ? block.title || t('untitled')
      : t(block.kind === 'away' ? 'away' : block.kind === 'free' ? 'free' : 'busy')
  // A time later today reads as a time; one on another day names its day too.
  const untilOf = (until: Date) => (dayKey(until) === dayKey(now)
    ? formats.time.format(until) : [formats.date.format(until), formats.time.format(until)].join(', '))
  const statusLine = (status: PersonNow | undefined): string | null => {
    if (!status) return null
    if (status.kind === 'away') return t('now.awayUntil', { time: untilOf(status.until) })
    if (status.kind === 'busy') return t('now.busyUntil', { time: untilOf(status.until) })
    if (status.kind === 'off') return status.until ? t('now.notWorkingUntil', { time: untilOf(status.until) }) : t('notWorking')
    return status.until ? t('now.freeUntil', { time: untilOf(status.until) }) : t('now.freeToday')
  }
  // A person whose clock differs from the reader's says where they are and by how much.
  const zoneLine = (row: AvailabilityRow): string | null => {
    const difference = clockDifferenceHours(row.timeZone, now)
    if (difference === null || !row.timeZone) return null
    const hoursApart = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(Math.abs(difference))
    return t(difference > 0 ? 'zone.ahead' : 'zone.behind', { place: zonePlace(row.timeZone), hours: hoursApart })
  }

  return (
    <div
      aria-label={t('grid.label')}
      className="tcal-grid"
      data-view={week ? 'week' : 'day'}
      ref={gridRef}
      role="table"
      style={{ '--tcal-divisions': divisions } as CSSProperties}
    >
      <div className="tcal-row tcal-head" role="row">
        <div className="tcal-who" role="columnheader"><span className="tcal-sr">{t('grid.person')}</span></div>
        <div className="tcal-scale" role="columnheader">
          {week ? days.map((day) => (
            <span className="tcal-scale-day" data-today={dayKey(day) === todayKey ? '' : undefined} key={dayKey(day)}>
              {formats.day.format(day)}
            </span>
          )) : Array.from({ length: hourCount }, (_, index) => (
            <span className="tcal-scale-hour" key={index}>
              {index % labelEvery === 0 ? String(hours.from + index).padStart(2, '0') : ''}
            </span>
          ))}
        </div>
      </div>

      <div className="tcal-row tcal-free-row" data-free-slots={free.blocks.length} role="row">
        <div className="tcal-who" role="rowheader">
          <span className="tcal-who-text">
            <span className="tcal-free-title">{t('freeTime.title')}</span>
            {free.checked < free.total ? (
              <span className="tcal-who-note">{t('freeTime.checked', { checked: free.checked, total: free.total })}</span>
            ) : null}
          </span>
        </div>
        <div className="tcal-lane" role="cell">
          {free.checked === 0 ? (
            <p className="tcal-unknown"><span>{t('freeTime.nobody')}</span></p>
          ) : free.blocks.map((slot) => {
            const range = t('timeRange', { start: formats.time.format(slot.start), end: formats.time.format(slot.end) })
            const when = week ? [formats.date.format(slot.start), range].join(', ') : range
            return (
              <button
                aria-label={t('freeTime.slot', { when })}
                className="tcal-free"
                key={slot.key}
                onClick={() => onPickSlot({ start: slot.start, end: slot.end })}
                style={{ left: `${slot.left}%`, width: `${slot.width}%` }}
                title={t('freeTime.slot', { when })}
                type="button"
              >
                <span aria-hidden="true" className="tcal-block-text">{range}</span>
              </button>
            )
          })}
        </div>
      </div>

      {rows.map((row) => {
        const name = nameOf(row)
        const line = statusLine(statuses?.get(row.userId)) ?? zoneLine(row)
        return (
          <div
            className="tcal-row"
            data-person-colour={colours.get(row.userId)}
            data-self={row.self ? '' : undefined}
            data-state={row.state}
            key={row.userId}
            role="row"
          >
            <div className="tcal-who" role="rowheader">
              <UserAvatar displayName={row.displayName} size={28} token={token} userId={row.userId} />
              <span className="tcal-who-text">
                <button className="tcal-who-name" onClick={() => onOpenPerson(row.userId)} title={t('row.openWeek', { name })} type="button">
                  {name}
                </button>
                {line ? <span className="tcal-who-note">{line}</span> : null}
              </span>
            </div>
            <div className="tcal-lane" role="cell">
              {row.shades.map((shade) => (
                <span aria-hidden="true" className="tcal-shade" key={shade.key}
                  style={{ left: `${shade.left}%`, width: `${shade.width}%` }} />
              ))}
              {row.blocks.map((block) => (
                <button
                  aria-label={[name, whenOf(block), whatOf(block), block.location, alsoIn(block, row)]
                    .filter(Boolean).join(', ')}
                  className="tcal-block"
                  data-all-day={block.allDay ? '' : undefined}
                  data-kind={block.kind}
                  data-linked={block.meeting !== undefined && block.meeting === linked ? '' : undefined}
                  data-meeting={block.meeting}
                  onBlur={() => setPointed(null)}
                  onFocus={() => setPointed(block.meeting ?? null)}
                  onPointerEnter={() => setPointed(block.meeting ?? null)}
                  onPointerLeave={() => setPointed(null)}
                  data-titled={block.title !== undefined ? '' : undefined}
                  key={block.key}
                  onClick={(event) => {
                    anchorRef.current = event.currentTarget
                    setOpen({ block, row })
                  }}
                  style={{ left: `${block.left}%`, width: `${block.width}%` }}
                  type="button"
                >
                  <span aria-hidden="true" className="tcal-block-text">
                    {block.title !== undefined ? block.title || t('untitled')
                      : block.allDay || block.kind === 'away' ? whatOf(block) : ''}
                  </span>
                </button>
              ))}
              {row.state === 'shown' ? null : (
                <p className="tcal-unknown">
                  <span>{t(REASONS[row.state])}</span>
                  <span className="tcal-unknown-note">{t('row.notCountedFree')}</span>
                </p>
              )}
            </div>
          </div>
        )
      })}

      {nowPercent === null ? null : (
        <div
          aria-label={t('now.line', { time: formats.time.format(now) })}
          className="tcal-now"
          role="img"
          style={{ '--tcal-now': nowPercent / 100 } as CSSProperties}
        />
      )}

      <Popover
        anchorRef={anchorRef}
        className="tcal-details rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] shadow-lg"
        label={open ? whatOf(open.block) : t('busy')}
        onClose={() => setOpen(null)}
        open={open !== null}
        placement="bottom-start"
      >
        {open ? (
          <div className="tcal-details-body" data-person-colour={colours.get(open.row.userId)}>
            <p className="tcal-details-who"><span aria-hidden="true" className="tcal-swatch" />{nameOf(open.row)}</p>
            <p className="tcal-details-what">{whatOf(open.block)}</p>
            <p className="tcal-details-when">{whenOf(open.block)}</p>
            {open.block.location ? <p className="tcal-details-where">{open.block.location}</p> : null}
            {alsoIn(open.block, open.row) ? <p className="tcal-details-also">{alsoIn(open.block, open.row)}</p> : null}
            {open.block.guests ? (
              <p className="tcal-details-guests">
                {t('details.with', { guests: open.block.guests
                  .map((address) => guestNames.get(address.toLowerCase()) ?? address).join(', ') })}
                {open.block.moreGuests ? ' ' + t('details.more', { count: open.block.moreGuests }) : ''}
              </p>
            ) : null}
            {open.block.title === undefined && open.block.kind === 'busy' && !open.row.self ? (
              <p className="tcal-details-note">{t('details.busyOnly', { name: nameOf(open.row) })}</p>
            ) : null}
            {open.block.kind === 'free' ? <p className="tcal-details-note">{t('details.markedFree')}</p> : null}
          </div>
        ) : null}
      </Popover>
    </div>
  )
}
