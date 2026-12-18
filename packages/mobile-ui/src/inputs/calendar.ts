/** The days a month's grid shows, in weeks, with nulls before the first and after the last day. */
export function monthGrid(year: number, month: number, weekStartsOn: 0 | 1): (number | null)[][] {
  const first = new Date(year, month, 1).getDay()
  const lead = (first - weekStartsOn + 7) % 7
  const days = new Date(year, month + 1, 0).getDate()
  const cells: (number | null)[] = [
    ...Array.from({ length: lead }, () => null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7))
}
