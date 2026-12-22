import type { AdminItem } from '../../../lib/native-admin-presentation'

// A fixed date keeps the native time picker independent of today's daylight-saving transition.
// Only the wall-clock hours and minutes go into the selected notification time zone.
export function clock(id: string, label: string, value: string, change: (next: string) => void): AdminItem {
  const [hours = 0, minutes = 0] = value.split(':').map(Number)
  return { id, kind: 'clock', label, value: String(new Date(2024, 0, 1, hours, minutes).getTime()),
    run: next => change(new Date(next).toTimeString().slice(0, 5)) }
}
