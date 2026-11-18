import { useAuthSession } from '../../../providers/auth-session-context'

/**
 * Whether Tables is on for this deployment: `features.tables` from
 * `GET /api/auth/me`, and off when it is false or absent. Off, the section's
 * routes answer the shared not-found page and every doorway into it is gone:
 * Documents' Make a table from this, the spreadsheet import's Import it as a
 * table instead, and the conversation card's Open table.
 * docs/plans/2026-11-17-team-databases/interface.md → "Where it lives"
 */
export const useTablesEnabled = (): boolean => useAuthSession().me?.features?.tables === true
