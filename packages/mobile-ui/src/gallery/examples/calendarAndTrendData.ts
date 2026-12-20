import type { NessieCalendarLane, NessieCalendarTick } from '../../lists/NessieCalendarGrid'
import type { NessieTrendPoint, NessieTrendSeries } from '../../lists/NessieTrendChart'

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

export const trendSeries: NessieTrendSeries[] = [{ label: 'Closed tickets', tone: 'success' }]
export const trendPoints: NessieTrendPoint[] = [
  { label: 'Mon', values: [4] }, { label: 'Tue', values: [7] }, { label: 'Wed', values: [6] },
]
