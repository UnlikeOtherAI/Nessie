// The invented customer the handover band follows: the agent's message, the
// brief and the three weeks before them all tell this one story. Names stay as
// typed in every language; the words around them are the catalog's.
export const agent = 'Scout'
export const person = { initials: 'PS', name: 'Priya Shah' }
export const company = 'Northway Group'

export type Contact = 'email' | 'text' | 'reply' | 'meeting'

/**
 * Day by day, the conversation the brief sums up: four emails and two texts
 * from the agent over three weeks, the buyer's replies (twice about delivery
 * times, then yes to a meeting) and, on the last day, the meeting booked.
 */
export const conversation: { day: number; kind: Contact }[] = [
  { day: 1, kind: 'email' },
  { day: 4, kind: 'email' },
  { day: 6, kind: 'reply' },
  { day: 7, kind: 'email' },
  { day: 11, kind: 'text' },
  { day: 15, kind: 'reply' },
  { day: 16, kind: 'email' },
  { day: 19, kind: 'text' },
  { day: 20, kind: 'reply' },
  { day: 21, kind: 'meeting' },
]
