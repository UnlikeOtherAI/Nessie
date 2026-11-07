import type { MockScreen } from './mock-types'

/** One responsive financial body; the phone retains its authored contextual doorways. */
export const financeInventory = (desktop: Record<string, MockScreen>,
  mobile?: Record<string, MockScreen>): Record<string, MockScreen> => !mobile ? desktop : Object.fromEntries(
  Object.entries(desktop).map(([id, screen]) => [`m_${id}`, { ...screen, id: `m_${id}`,
    context: mobile[`m_${id}`]!.context }]),
)
