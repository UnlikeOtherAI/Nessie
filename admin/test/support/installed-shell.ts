/**
 * What the last phone app that showed the web page accepted from it. Phones
 * still have that app, and its source is gone from the repository. This copy of
 * its two checks is what the web may not stop satisfying.
 */
type Message = Readonly<Record<string, unknown>>

const isOneOf = (values: readonly string[], value: unknown): boolean =>
  typeof value === 'string' && values.includes(value)
const isPosition = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const SCREEN_SECTIONS = [
  'channels', 'comms', 'projects', 'knowledge', 'admin', 'search', 'finance', 'dev', 'tables',
  'family-home', 'family-chat', 'family-lists', 'family-calendar', 'family-notes', 'family-helpers',
  'family-safe', 'family-parents', 'family-me', 'family-help',
]
const SCREEN_TYPES = ['root', 'detail', 'nested', 'tabHost', 'flow']
const LIST_COLUMN_SECTIONS = ['channels', 'comms', 'projects', 'knowledge', 'admin']

export const installedShellTakesScreen = (message: Message): boolean =>
  message.type === 'nessie:screen'
  && typeof message.path === 'string'
  && typeof message.title === 'string'
  && isOneOf(SCREEN_SECTIONS, message.section)
  && isOneOf(SCREEN_TYPES, message.screenType)
  && typeof message.depth === 'number'
  && typeof message.hasBack === 'boolean'

/** A column that is gone (`section: null`) needs no position. */
export const installedShellTakesListColumn = (message: Message): boolean => {
  if (message.type !== 'nessie:list-column') return false
  if (message.section === null) return true
  return isOneOf(LIST_COLUMN_SECTIONS, message.section)
    && isPosition(message.left) && isPosition(message.right) && message.right > message.left
}
