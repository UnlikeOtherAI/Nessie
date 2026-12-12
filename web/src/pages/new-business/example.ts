// The invented customer the handover band follows: the agent's message, the
// brief and the three weeks before them all tell this one story. Names stay as
// typed in every language; the words around them are the catalog's.
export const agent = 'Scout'
export const person = { initials: 'PS', name: 'Priya Shah' }
export const company = 'Northway Group'

/**
 * How to reach the buyer, as the agent has her: an address on a domain
 * reserved for examples and a number from the UK range kept for drama, so
 * neither reaches anyone real.
 */
export const buyer = { email: 'dana.whitfield@northway.example', phone: '+44 7700 900461' }

export type BriefFile = 'spec' | 'quote' | 'thread' | 'invite'

/** What the agent attached to the brief, in the order a salesperson opens them. */
export const briefFiles: { key: BriefFile; type: 'PDF' | 'XLSX' | 'ICS' }[] = [
  { key: 'spec', type: 'PDF' },
  { key: 'quote', type: 'XLSX' },
  { key: 'thread', type: 'PDF' },
  { key: 'invite', type: 'ICS' },
]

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
