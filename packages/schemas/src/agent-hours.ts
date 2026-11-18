import type { UiLanguage } from './identity.js'
import { AGENT_HOURS_DAYS, type AgentHours, type AgentHoursDay } from './member-agent-rules.js'

/**
 * Agent hours as a clock check (docs/standards/member-agent-rules.md → "Agent
 * hours"): whether a member's agents answer at an instant, and when they next
 * do. A structural fact — the time in the hours' own zone against the chosen
 * days and times — so it reads nothing anybody wrote.
 */

const MINUTES_PER_DAY = 1440

const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

const WEEKDAY_INDEX: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }

/** The weekday (Monday 0) and minute of the day at `now` in `timeZone`. */
export const localClock = (now: Date, timeZone: string): { day: number; minutes: number } => {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? ''
  return { day: WEEKDAY_INDEX[part('weekday')] ?? 0, minutes: Number(part('hour')) * 60 + Number(part('minute')) }
}

/** When the agents next answer: in `dayOffset` days (0 today, 7 a week from today), at `start`. */
export type AgentHoursReopening = { dayOffset: number; day: AgentHoursDay; start: string }

export type AgentHoursState = { open: true } | { open: false; reopens: AgentHoursReopening }

/**
 * Whether the agents answer at `now`. A window whose end is not after its
 * start runs past midnight; its early hours belong to the day it started on,
 * so Friday 20:00–02:00 is open at 01:00 on Saturday and not on Friday.
 */
export const agentHoursState = (hours: AgentHours, now: Date): AgentHoursState => {
  const { day, minutes } = localClock(now, hours.timeZone)
  const start = minutesOf(hours.start)
  const end = minutesOf(hours.end)
  const wraps = end <= start
  const chosen = (index: number) => hours.days.includes(AGENT_HOURS_DAYS[((index % 7) + 7) % 7]!)
  const today = chosen(day) && (wraps ? minutes >= start : minutes >= start && minutes < end)
  const fromYesterday = wraps && chosen(day - 1) && minutes < end
  if (today || fromYesterday) return { open: true }
  for (let offset = 0; offset <= 7; offset += 1) {
    if (!chosen(day + offset) || (offset === 0 && minutes >= start)) continue
    const reopensOn = AGENT_HOURS_DAYS[(day + offset) % 7]!
    return { open: false, reopens: { dayOffset: offset, day: reopensOn, start: hours.start } }
  }
  // Unreachable: a valid value chooses at least one day.
  return { open: true }
}

/** Minutes until the next opening, for tests and the doorway's summary. */
export const minutesUntilReopening = (hours: AgentHours, now: Date, reopens: AgentHoursReopening): number => {
  const { minutes } = localClock(now, hours.timeZone)
  return reopens.dayOffset * MINUTES_PER_DAY + minutesOf(reopens.start) - minutes
}

// ─── The line an agent posts outside its member's hours ──────────────────

type DayWords = { today: string; tomorrow: string; days: Record<AgentHoursDay, string> }

const DAY_WORDS: Record<'en' | 'cs' | 'de' | 'fr' | 'it' | 'es', DayWords> = {
  en: { today: 'today', tomorrow: 'tomorrow', days: {
    mon: 'on Monday', tue: 'on Tuesday', wed: 'on Wednesday', thu: 'on Thursday',
    fri: 'on Friday', sat: 'on Saturday', sun: 'on Sunday' } },
  cs: { today: 'dnes', tomorrow: 'zítra', days: {
    mon: 'v pondělí', tue: 'v úterý', wed: 've středu', thu: 've čtvrtek',
    fri: 'v pátek', sat: 'v sobotu', sun: 'v neděli' } },
  de: { today: 'heute', tomorrow: 'morgen', days: {
    mon: 'am Montag', tue: 'am Dienstag', wed: 'am Mittwoch', thu: 'am Donnerstag',
    fri: 'am Freitag', sat: 'am Samstag', sun: 'am Sonntag' } },
  fr: { today: 'aujourd’hui', tomorrow: 'demain', days: {
    mon: 'lundi', tue: 'mardi', wed: 'mercredi', thu: 'jeudi',
    fri: 'vendredi', sat: 'samedi', sun: 'dimanche' } },
  it: { today: 'oggi', tomorrow: 'domani', days: {
    mon: 'lunedì', tue: 'martedì', wed: 'mercoledì', thu: 'giovedì',
    fri: 'venerdì', sat: 'sabato', sun: 'domenica' } },
  es: { today: 'hoy', tomorrow: 'mañana', days: {
    mon: 'el lunes', tue: 'el martes', wed: 'el miércoles', thu: 'el jueves',
    fri: 'el viernes', sat: 'el sábado', sun: 'el domingo' } },
}

const dayWordsOf = (language: UiLanguage): DayWords =>
  DAY_WORDS[language === 'en-GB' || language === 'en-US' ? 'en' : language]

const twelveHour = (time: string): string => {
  const hour = Number(time.slice(0, 2))
  return `${hour % 12 === 0 ? 12 : hour % 12}:${time.slice(3, 5)} ${hour < 12 ? 'AM' : 'PM'}`
}

const LINES: Record<UiLanguage, (day: string, time: string) => string> = {
  'en-GB': (day, time) => `I'm not answering at the moment. I'll be back ${day} at ${time}.`,
  'en-US': (day, time) => `I'm not answering at the moment. I'll be back ${day} at ${twelveHour(time)}.`,
  cs: (day, time) => `Teď neodpovídám. Zase odpovídám ${day} od ${time}.`,
  de: (day, time) => `Gerade antworte ich nicht. Ich bin ${day} ab ${time} Uhr wieder da.`,
  fr: (day, time) => `Je ne réponds pas pour le moment. Je reviens ${day} à partir de ${time}.`,
  it: (day, time) => `Al momento non rispondo. Torno ${day} dalle ${time}.`,
  es: (day, time) => `Ahora mismo no respondo. Vuelvo ${day} a partir de ${time.startsWith('01:') ? 'la' : 'las'} ${time}.`,
}

/**
 * The one fixed line an agent posts when a member writes outside their hours,
 * in the member's own interface language: that it is not answering now, and
 * when it is back.
 */
export const agentHoursAwayLine = (language: UiLanguage, reopens: AgentHoursReopening): string => {
  const words = dayWordsOf(language)
  const day = reopens.dayOffset === 0 ? words.today
    : reopens.dayOffset === 1 ? words.tomorrow : words.days[reopens.day]
  return LINES[language](day, reopens.start)
}
