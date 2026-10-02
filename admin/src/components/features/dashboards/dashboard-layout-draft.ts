import { DashboardLayoutSchema, type DashboardLayout } from '@nessie/schemas'

export type DashboardLayoutDraft = { layout: DashboardLayout; revision: number }

/** A restored arrangement must retain the revision it was edited against. */
export const reviveDashboardLayoutDraft = (value: unknown): DashboardLayoutDraft | null => {
  if (!value || typeof value !== 'object') return null
  const stored = value as Record<string, unknown>
  const parsed = DashboardLayoutSchema.safeParse(stored.layout)
  if (parsed.success && Number.isInteger(stored.revision) && Number(stored.revision) >= 0) {
    return { layout: parsed.data, revision: Number(stored.revision) }
  }
  // Existing unsaved arrangements predate the revision envelope. Keep the
  // person's work, but require conflict resolution instead of assuming that
  // it was edited against today's server revision (dashboards start at 1).
  const previous = DashboardLayoutSchema.safeParse(value)
  return previous.success ? { layout: previous.data, revision: 0 } : null
}
