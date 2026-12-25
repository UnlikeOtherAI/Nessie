import type { NessieCalendarLane, NessieCalendarTick } from '../../lists/NessieCalendarGrid'
import type { NessieDay, NessieDayMark } from '../../lists/NessieDayGrid'
import type { NessieChartSeries } from '../../charts/chartParts'

export const calendarTicks: NessieCalendarTick[] = [
  { position: 0, label: '08:00' }, { position: 0.5, label: '12:00' }, { position: 1, label: '16:00' },
]

export function calendarLanes(select: (title: string) => void): NessieCalendarLane[] {
  return [
    {
      label: 'Ana Novak', detail: '09:00–16:00', working: [{ start: 0.125, end: 1 }],
      onLabelPress: () => select('Ana Novak'),
      blocks: [
        { span: { start: 0.25, end: 0.5 }, label: 'Planning · 10:00–12:00', onPress: () => select('Planning') },
        { span: { start: 0.375, end: 0.625 }, label: 'Review · 11:00–13:00', onPress: () => select('Review') },
      ],
    },
    {
      label: 'Sam Lee', detail: '08:00–14:00', working: [{ start: 0, end: 0.75 }],
      blocks: [{ span: { start: 0.5, end: 0.75 }, label: 'Available · 12:00–14:00', tone: 'success' }],
    },
  ]
}

export const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const plannedDays: Record<number, NessieDayMark[]> = {
  2: [{ label: 'Kitchen fitting' }],
  9: [
    { label: 'Kitchen fitting' }, { label: 'Drive to site', tone: 'info' }, { label: 'Team meeting', tone: 'info' },
    { label: 'Quote', tone: 'success' },
  ],
  11: [{ label: 'Kitchen fitting' }, { label: 'Needs one more', tone: 'warning' }],
  23: [{ label: 'Away', tone: 'warning' }],
}

/** December 2026 in whole weeks, from Monday 30 November. */
export const monthDays: NessieDay[] = Array.from({ length: 35 }, (_, index) => {
  const number = index === 0 ? 30 : index <= 31 ? index : index - 31
  const marks = plannedDays[index] ?? []
  return {
    label: String(number), marks, isToday: index === 9, isMuted: index === 0 || index > 31,
    accessibilityLabel: [String(number), ...marks.map((mark) => mark.label)].join(', '),
  }
})

export const trendCategories = ['Mon', 'Tue', 'Wed']
export const trendValues = [4, 7, 6]
export const trendSeries: NessieChartSeries[] = [
  { label: 'Closed tickets', tone: { status: 'success' }, values: trendValues },
]
