import { useMemo } from 'react'
import { FamHours, FamNotice, FamWarning, type FamHoursDay } from '@nessie/family-ui'
import { useTranslation } from 'react-i18next'

import { useClashWords } from './clash-words'
import { entryColour, useEntryWords } from './useEntryWords'
import { entryOpens, minutesOf, type FamilyPerson, type WeekDay, type WeekEntry } from './week'

/**
 * The days against the clock: one on a phone, seven beside each other where
 * there is room. What has no time — a whole day, a job — stands above the
 * hours under "To do". Two things at once for one person are said in a
 * sentence first, while they are still ahead, then drawn side by side. A press on an empty day adds to it.
 */
export const HoursView = ({
  child, days, formats, markedKey, now, onAdd, onOpen, people, selfId, todayKey, who, wide,
}: {
  child: boolean
  days: readonly WeekDay[]
  formats: {
    day: Intl.DateTimeFormat
    strip: { date: Intl.DateTimeFormat; weekday: Intl.DateTimeFormat }
    time: Intl.DateTimeFormat
  }
  /** The entry just added, drawn marked. */
  markedKey: string | null
  now: Date
  onAdd: (dayKey: string) => void
  onOpen: (entry: WeekEntry) => void
  people: ReadonlyMap<string, FamilyPerson>
  selfId: string | null
  todayKey: string
  /** Only this person's clashes, when the page shows one person's week. */
  who: string | null
  /** The day in hand, drawn wider than the others in a week. */
  wide: string
}) => {
  const { t } = useTranslation('family-calendar')
  const words = useEntryWords(people, formats.time)
  const clashes = useClashWords({ child, people, selfId, time: formats.time })
  const hour = useMemo(() => new Map(Array.from({ length: 24 }, (_, index) =>
    [index, formats.time.format(new Date(2026, 0, 1, index))])), [formats.time])

  const block = (entry: WeekEntry) => {
    const { faces, label, title, when } = words(entry, entry.key === markedKey)
    return {
      clash: entry.clash, colour: entryColour(faces), done: entry.done, key: entry.key, label,
      marked: entry.key === markedKey, onOpen: entryOpens(entry) ? () => onOpen(entry) : undefined,
      over: !entry.allDay && entry.kind !== 'item' && entry.end <= now, time: when, title,
    }
  }
  const drawn: FamHoursDay[] = days.map((day) => ({
    entries: day.entries.filter((entry) => !entry.allDay && entry.kind !== 'item')
      .map((entry) => ({ ...block(entry), ...minutesOf(entry, day.date) })),
    heading: { date: formats.strip.date.format(day.date), name: formats.strip.weekday.format(day.date) },
    key: day.key,
    label: t('addTo', { day: formats.day.format(day.date) }),
    onAdd: () => onAdd(day.key),
    shelf: day.entries.filter((entry) => entry.allDay || entry.kind === 'item').map((entry) => {
      const { time, ...rest } = block(entry)
      return { ...rest, job: entry.kind === 'item', time: entry.allDay ? undefined : time }
    }),
    today: day.key === todayKey,
  }))
  const only = days.length === 1 ? days[0] : undefined
  const lines = days.flatMap((day) => clashes.sentences(day.entries.filter((entry) => entry.end > now), who)
    .map((line) => ({ day, line })))
  return (
    <div className="fcal-hours" data-testid="fcal-hours">
      {lines.map(({ day, line }) => (
        <FamNotice icon={<FamWarning />} key={`${day.key} ${line}`} note={only ? undefined : formats.day.format(day.date)}
          tone="alert">{line}</FamNotice>
      ))}
      {only && only.entries.length === 0 ? <p className="fam-quiet" data-testid="fcal-day-empty">{t('nothingOn')}</p> : null}
      <div className="fcal-hours-scroll">
        <FamHours
          days={drawn}
          earlierLabel={(count) => t('earlierHours', { number: count })}
          hourLabel={(value) => hour.get(value) ?? ''}
          label={only ? formats.day.format(only.date) : t('weekStrip')}
          nowMinutes={now.getHours() * 60 + now.getMinutes()}
          shelfLabel={t('item.toDo')}
          wide={wide}
        />
      </div>
    </div>
  )
}
