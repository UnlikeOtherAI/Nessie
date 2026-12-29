import type { T3SessionList } from '@nessie/schemas/dev-machines'
import { defineMenu, markCurrent } from '../menu-model'
import { readT3Lists, t3Entries, t3Write } from './dev-t3'

/**
 * The coding sessions T3 Code runs on the person's computers, laid out as T3's
 * own phone app does: search and filters, what is open, then folded shelves.
 * It is a screen of its own on phones and tablets, opened from Dev's menu.
 */
export const sessionsMenu = defineMenu<T3SessionList[]>({
  id: 'dev-sessions',
  root: '/dev/sessions',
  read: (get, _input, previous) => readT3Lists(get, previous),
  act: (command, data, input) => t3Write(command, data ?? [], input),
  draw: (data, input) => ({
    id: 'dev-sessions', label: input.copy.dev.sessions, entries: markCurrent(t3Entries(data, input), input.current),
  }),
})
